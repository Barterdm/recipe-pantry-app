import os
import re
import json
import time
import requests
from bs4 import BeautifulSoup
from urllib.parse import urljoin
from supabase import create_client, Client

SUPABASE_URL = os.environ.get("SUPABASE_URL", "YOUR_SUPABASE_URL")
SUPABASE_SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_KEY", "YOUR_SERVICE_ROLE_KEY")
supabase: Client = create_client(SUPABASE_URL, SUPABASE_SERVICE_KEY)

BASE_URL = "https://myplate.food"
INDEX_URL = f"{BASE_URL}/recipes"
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; RecipePantryImporter/1.0)"}

REGION_KEYWORDS = {
    "italian": "Italian",
    "mexican": "Mexican",
    "asian": "Asian",
    "chinese": "Chinese",
    "japanese": "Japanese",
    "thai": "Thai",
    "indian": "Indian",
    "french": "French",
    "greek": "Greek",
    "mediterranean": "Mediterranean",
    "creole": "American",
    "cajun": "American",
    "southwest": "American",
    "spanish": "Spanish",
    "cuban": "Cuban",
    "middle eastern": "Middle Eastern",
}

SEAFOOD_WORDS = ["fish", "salmon", "tuna", "shrimp", "prawn", "cod", "crab", "lobster", "seafood", "tilapia", "trout", "sardine", "clam", "mussel"]
MEAT_WORDS = ["chicken", "beef", "pork", "lamb", "bacon", "sausage", "ham", "turkey", "duck", "steak", "meat", "veal", "ground chuck"]
SPICY_WORDS = ["spicy", "chili", "chilli", "jalapeno", "habanero", "cayenne", "curry", "sriracha", "hot sauce", "chipotle", "paprika", "creole"]
DESSERT_WORDS = ["dessert", "cake", "cookie", "pie", "brownie", "pudding", "ice cream", "tart", "pastry", "crisp", "cobbler", "muffin", "cupcake"]
DAIRY_EGG_WORDS = ["milk", "cheese", "butter", "yogurt", "cream", "egg", "eggs", "honey"]


def normalize_ingredient(line: str) -> str:
    text = line.lower().strip()
    text = re.sub(r"\([^)]*\)", "", text)
    text = re.sub(r"^[\d\s/.,-]+", "", text)
    text = re.sub(
        r"^(cups?|tbsp\.?|tablespoons?|tsp\.?|teaspoons?|lbs?\.?|pounds?|oz\.?|ounces?|cloves?|cans?|packages?|slices?|pinch|dash|g|grams?|kg|ml|liters?|bunch|head|sprigs?|stalks?|medium|large|small)\s+",
        "",
        text,
    )
    text = re.sub(r"^of\s+", "", text)
    text = text.split(",")[0].strip()
    return text


def get_recipe_urls() -> list[str]:
    resp = requests.get(INDEX_URL, headers=HEADERS, timeout=20)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "html.parser")

    urls = set()
    for a in soup.find_all("a", href=True):
        href = a["href"].strip()
        if "/recipes/" in href and href.rstrip("/") != "/recipes":
            full_url = urljoin(BASE_URL, href).split("?")[0].split("#")[0]
            urls.add(full_url)
    return sorted(urls)


def extract_json_ld_recipe(soup: BeautifulSoup):
    for script in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(script.string or "")
        except json.JSONDecodeError:
            continue

        candidates = []
        if isinstance(data, list):
            candidates.extend(data)
        elif isinstance(data, dict):
            if "@graph" in data and isinstance(data["@graph"], list):
                candidates.extend(data["@graph"])
            else:
                candidates.append(data)

        for item in candidates:
            item_type = item.get("@type")
            if item_type == "Recipe" or (isinstance(item_type, list) and "Recipe" in item_type):
                return item
    return None


def parse_instructions(raw_instructions) -> list[str]:
    steps = []
    if isinstance(raw_instructions, str):
        steps = [s.strip() for s in raw_instructions.splitlines() if s.strip()]
    elif isinstance(raw_instructions, list):
        for entry in raw_instructions:
            if isinstance(entry, str) and entry.strip():
                steps.append(entry.strip())
            elif isinstance(entry, dict):
                text = entry.get("text") or entry.get("name") or ""
                if text.strip():
                    steps.append(text.strip())
    return steps


def build_recipe_record(url: str):
    resp = requests.get(url, headers=HEADERS, timeout=20)
    if resp.status_code != 200:
        return None

    soup = BeautifulSoup(resp.text, "html.parser")
    ld = extract_json_ld_recipe(soup)
    if not ld:
        return None

    title = (ld.get("name") or "").strip()
    display_ingredients = [
        str(i).strip() for i in (ld.get("recipeIngredient") or []) if str(i).strip()
    ]
    instructions = parse_instructions(ld.get("recipeInstructions"))

    if not title or not display_ingredients or not instructions:
        return None

    normalized = list(
        dict.fromkeys([normalize_ingredient(i) for i in display_ingredients if normalize_ingredient(i)])
    )
    full_text = f"{title} {' '.join(display_ingredients)}".lower()

    # Determine Region
    region = "American"
    cuisine = ld.get("recipeCuisine")
    if isinstance(cuisine, list) and cuisine:
        cuisine = cuisine[0]
    cuisine_str = str(cuisine or "").lower()

    for kw, label in REGION_KEYWORDS.items():
        if kw in cuisine_str or kw in title.lower():
            region = label
            break

    # Determine App Taste Tags
    app_tags = set()
    if any(w in full_text for w in SPICY_WORDS):
        app_tags.add("Spicy")
    if any(w in full_text for w in DESSERT_WORDS):
        app_tags.add("Dessert")
    if any(w in full_text for w in SEAFOOD_WORDS):
        app_tags.add("Seafood")

    has_meat = any(w in full_text for w in MEAT_WORDS)
    has_seafood = "Seafood" in app_tags
    has_dairy_egg = any(w in full_text for w in DAIRY_EGG_WORDS)

    if not has_meat and not has_seafood:
        app_tags.add("Vegetarian")
        if not has_dairy_egg:
            app_tags.add("Vegan")

    if "Dessert" not in app_tags:
        app_tags.add("Savory")

    return {
        "title": title,
        "region": region,
        "tags": sorted(list(app_tags)),
        "display_ingredients": display_ingredients,
        "normalized_ingredients": normalized,
        "instructions": instructions,
        "image_url": None,  # Kept null to avoid hotlinking external image bandwidth
    }


def main():
    print("Fetching MyPlate Kitchen recipe list...")
    urls = get_recipe_urls()
    print(f"Found {len(urls)} recipe URLs.")

    # Load existing titles so we don't insert duplicates
    existing_res = supabase.table("recipes").select("title").execute()
    existing_titles = {row["title"].strip().lower() for row in (existing_res.data or [])}

    batch = []
    skipped = 0

    for idx, url in enumerate(urls, start=1):
        try:
            record = build_recipe_record(url)
            if record and record["title"].lower() not in existing_titles:
                batch.append(record)
                existing_titles.add(record["title"].lower())
            else:
                skipped += 1
        except Exception as e:
            print(f"Error on {url}: {e}")
            skipped += 1

        # Upload every 50 recipes
        if len(batch) >= 50:
            supabase.table("recipes").insert(batch).execute()
            print(f"[{idx}/{len(urls)}] Uploaded batch of {len(batch)} recipes...")
            batch = []

        # Polite delay between requests
        time.sleep(0.25)

    if batch:
        supabase.table("recipes").insert(batch).execute()
        print(f"Uploaded final batch of {len(batch)} recipes.")

    print(f"Done! Skipped/duplicate: {skipped}.")


if __name__ == "__main__":
    main()