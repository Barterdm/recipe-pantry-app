import os
import re
import glob
from supabase import create_client, Client

# Set these in your terminal or replace with your Supabase credentials
SUPABASE_URL = os.environ.get("SUPABASE_URL", "YOUR_SUPABASE_URL")
SUPABASE_SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_KEY", "YOUR_SERVICE_ROLE_KEY")

supabase: Client = create_client(SUPABASE_URL, SUPABASE_SERVICE_KEY)

REGION_MAP = {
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
    "american": "American",
    "german": "German",
    "russian": "Russian",
    "polish": "Polish",
    "spanish": "Spanish",
    "middle-eastern": "Middle Eastern",
}

SEAFOOD_WORDS = ["fish", "salmon", "tuna", "shrimp", "prawn", "cod", "crab", "lobster", "seafood", "anchovy", "clam", "mussel"]
MEAT_WORDS = ["chicken", "beef", "pork", "lamb", "bacon", "sausage", "ham", "turkey", "duck", "steak", "meat", "veal"]
SPICY_WORDS = ["spicy", "chili", "chilli", "jalapeno", "habanero", "cayenne", "curry", "sriracha", "hot sauce", "paprika"]
DESSERT_WORDS = ["dessert", "sweet", "cake", "cookie", "pie", "brownie", "pudding", "ice cream", "tart", "pastry"]


def normalize_ingredient(line: str) -> str:
    text = line.lower().strip()
    text = re.sub(r"\([^)]*\)", "", text)
    text = re.sub(r"^[\d\s/.,-]+", "", text)
    text = re.sub(
        r"^(cups?|tbsp\.?|tablespoons?|tsp\.?|teaspoons?|lbs?\.?|pounds?|oz\.?|ounces?|cloves?|cans?|packages?|slices?|pinch|dash|g|grams?|kg|ml|liters?|bunch|head|sprigs?|stalks?)\s+",
        "",
        text,
    )
    text = re.sub(r"^of\s+", "", text)
    text = text.split(",")[0].strip()
    return text


def parse_markdown_recipe(filepath: str):
    with open(filepath, "r", encoding="utf-8") as f:
        raw = f.read()

    # Extract YAML frontmatter
    fm_match = re.match(r"^---\s*\n(.*?)\n---\s*\n(.*)", raw, re.DOTALL)
    if not fm_match:
        return None

    frontmatter, body = fm_match.group(1), fm_match.group(2)

    title_match = re.search(r'^title:\s*["\']?(.*?)["\']?\s*$', frontmatter, re.MULTILINE)
    if not title_match:
        return None
    title = title_match.group(1).strip()

    tags_match = re.search(r"^tags:\s*\[(.*?)\]", frontmatter, re.MULTILINE)
    raw_tags = []
    if tags_match:
        raw_tags = [t.strip().strip("'\"") .lower() for t in tags_match.group(1).split(",") if t.strip()]

    # Split sections by ## headings
    sections = re.split(r"^##\s+", body, flags=re.MULTILINE)
    display_ingredients = []
    instructions = []

    for sec in sections[1:]:
        lines = sec.strip().splitlines()
        if not lines:
            continue
        heading = lines[0].strip().lower()
        content_lines = lines[1:]

        if "ingredient" in heading:
            for line in content_lines:
                cleaned = re.sub(r"^[-*•]\s+", "", line.strip())
                if cleaned and not cleaned.startswith("#") and not cleaned.startswith("!["):
                    display_ingredients.append(cleaned)
        elif "direction" in heading or "instruction" in heading or "method" in heading or "preparation" in heading:
            for line in content_lines:
                cleaned = re.sub(r"^(\d+\.|[-*•])\s+", "", line.strip())
                if cleaned and not cleaned.startswith("#") and not cleaned.startswith("!["):
                    instructions.append(cleaned)

    if not display_ingredients or not instructions:
        return None

    normalized = list(dict.fromkeys([normalize_ingredient(i) for i in display_ingredients if normalize_ingredient(i)]))
    full_text = f"{title} {' '.join(raw_tags)} {' '.join(display_ingredients)}".lower()

    # Determine Region
    region = "International"
    for key, label in REGION_MAP.items():
        if key in raw_tags or key in title.lower():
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
    if "vegan" in raw_tags or "fasting" in raw_tags:
        app_tags.add("Vegan")
        app_tags.add("Vegetarian")
    elif ("vegetarian" in raw_tags or "cheesefare" in raw_tags) or (not has_meat and not has_seafood and "Dessert" not in app_tags):
        app_tags.add("Vegetarian")

    if "Dessert" not in app_tags:
        app_tags.add("Savory")

    return {
        "title": title,
        "region": region,
        "tags": sorted(list(app_tags)),
        "display_ingredients": display_ingredients,
        "normalized_ingredients": normalized,
        "instructions": instructions,
        "image_url": None,
    }


def main():
    files = glob.glob("public-domain-recipes/content/*.md")
    batch = []
    skipped = 0

    for filepath in files:
        filename = os.path.basename(filepath).lower()
        if filename in ("_index.md", "example.md", "about.md"):
            continue

        recipe = parse_markdown_recipe(filepath)
        if recipe:
            batch.append(recipe)
        else:
            skipped += 1

    print(f"Parsed {len(batch)} recipes ({skipped} skipped). Uploading to Supabase...")

    # Upload in chunks of 50
    chunk_size = 50
    for i in range(0, len(batch), chunk_size):
        chunk = batch[i : i + chunk_size]
        supabase.table("recipes").insert(chunk).execute()
        print(f"Uploaded {min(i + chunk_size, len(batch))}/{len(batch)}")

    print("Done! Your Supabase recipes table is now populated with public-domain recipes.")


if __name__ == "__main__":
    main()