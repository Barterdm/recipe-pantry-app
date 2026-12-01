import os
import re
import glob
import subprocess
from supabase import create_client, Client
from postgrest.exceptions import APIError

SUPABASE_URL = os.environ.get("SUPABASE_URL", "YOUR_SUPABASE_URL")
SUPABASE_SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_KEY", "YOUR_SERVICE_ROLE_KEY")

REPO_URL = "https://github.com/LukeSmithxyz/based.cooking.git"
REPO_DIR = "based.cooking"

supabase: Client = create_client(SUPABASE_URL, SUPABASE_SERVICE_KEY)

REGION_MAP = {
    "italian": "Italian",
    "mexican": "Mexican",
    "asian": "Asian",
    "chinese": "Chinese",
    "japanese": "Japanese",
    "thai": "Thai",
    "indian": "Indian",
    "korean": "Korean",
    "vietnamese": "Vietnamese",
    "french": "French",
    "greek": "Greek",
    "mediterranean": "Mediterranean",
    "american": "American",
    "southern": "American",
    "cajun": "American",
    "german": "German",
    "russian": "Russian",
    "polish": "Polish",
    "spanish": "Spanish",
    "irish": "Irish",
    "british": "British",
    "middle-eastern": "Middle Eastern",
    "middle eastern": "Middle Eastern",
}

SEAFOOD_WORDS = [
    "fish", "salmon", "tuna", "shrimp", "prawn", "cod", "crab", "lobster",
    "seafood", "anchovy", "clam", "mussel", "trout", "tilapia", "sardine", "scallop",
]
MEAT_WORDS = [
    "chicken", "beef", "pork", "lamb", "bacon", "sausage", "ham", "turkey",
    "duck", "steak", "meat", "veal", "venison", "chorizo", "prosciutto", "salami",
]
SPICY_WORDS = [
    "spicy", "chili", "chilli", "jalapeno", "jalapeño", "habanero", "cayenne",
    "curry", "sriracha", "hot sauce", "paprika", "chipotle", "red pepper flakes",
]
DESSERT_WORDS = [
    "dessert", "sweet", "cake", "cookie", "pie", "brownie", "pudding",
    "ice cream", "tart", "pastry", "muffin", "cheesecake", "fudge", "pancake",
]
DAIRY_EGG_WORDS = ["milk", "cheese", "butter", "yogurt", "cream", "egg", "eggs", "honey"]


def ensure_repo_cloned():
    if not os.path.isdir(REPO_DIR):
        print(f"Cloning {REPO_URL}...")
        subprocess.run(["git", "clone", "--depth", "1", REPO_URL, REPO_DIR], check=True)
    else:
        print(f"Using existing {REPO_DIR}/ directory.")


def normalize_title_key(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", title.lower()).strip()


def fetch_existing_titles() -> set[str]:
    """Fetch all existing recipe titles using pagination so >1,000 rows are checked."""
    existing = set()
    page_size = 1000
    offset = 0

    while True:
        res = (
            supabase.table("recipes")
            .select("title")
            .range(offset, offset + page_size - 1)
            .execute()
        )
        rows = res.data or []
        for row in rows:
            if row.get("title"):
                existing.add(normalize_title_key(row["title"]))
        if len(rows) < page_size:
            break
        offset += page_size

    return existing


def clean_markdown_text(line: str) -> str:
    # Strip Markdown links [text](url) -> text and bold/italic markers
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", line)
    text = re.sub(r"[*_]{1,3}", "", text)
    return text.strip()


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


def extract_frontmatter_tags(frontmatter: str) -> list[str]:
    # Inline list: tags: ['italian', 'pasta'] or tags: ["italian", "pasta"]
    inline_match = re.search(r"^tags:\s*\[(.*?)\]", frontmatter, re.MULTILINE)
    if inline_match:
        return [
            t.strip().strip("'\"").lower()
            for t in inline_match.group(1).split(",")
            if t.strip()
        ]

    # Multi-line YAML list:
    # tags:
    #   - italian
    #   - pasta
    block_match = re.search(r"^tags:\s*\n((?:\s*-\s*.+\n?)+)", frontmatter, re.MULTILINE)
    if block_match:
        return [
            re.sub(r"^\s*-\s*", "", line).strip().strip("'\"").lower()
            for line in block_match.group(1).splitlines()
            if line.strip()
        ]

    return []


def parse_markdown_recipe(filepath: str):
    with open(filepath, "r", encoding="utf-8") as f:
        raw = f.read()

    fm_match = re.match(r"^---\s*\n(.*?)\n---\s*\n(.*)", raw, re.DOTALL)
    if not fm_match:
        return None

    frontmatter, body = fm_match.group(1), fm_match.group(2)

    title_match = re.search(r'^title:\s*["\']?(.*?)["\']?\s*$', frontmatter, re.MULTILINE)
    if not title_match:
        return None
    title = clean_markdown_text(title_match.group(1))
    if not title:
        return None

    raw_tags = extract_frontmatter_tags(frontmatter)

    # Split sections on ## headings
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
                stripped = line.strip()
                if not stripped or stripped.startswith("#") or stripped.startswith("!["):
                    continue
                cleaned = clean_markdown_text(re.sub(r"^[-*•]\s+", "", stripped))
                if cleaned:
                    display_ingredients.append(cleaned)
        elif any(k in heading for k in ("direction", "instruction", "method", "preparation", "step")):
            for line in content_lines:
                stripped = line.strip()
                if not stripped or stripped.startswith("#") or stripped.startswith("!["):
                    continue
                cleaned = clean_markdown_text(re.sub(r"^(\d+\.|[-*•])\s+", "", stripped))
                if cleaned:
                    instructions.append(cleaned)

    if not display_ingredients or not instructions:
        return None

    normalized = list(
        dict.fromkeys([normalize_ingredient(i) for i in display_ingredients if normalize_ingredient(i)])
    )
    full_text = f"{title} {' '.join(raw_tags)} {' '.join(display_ingredients)}".lower()

    # Map Region
    region = "International"
    for key, label in REGION_MAP.items():
        if key in raw_tags or key in title.lower():
            region = label
            break

    # Map Taste Tags
    app_tags = set()
    if any(w in full_text for w in SPICY_WORDS):
        app_tags.add("Spicy")
    if any(w in full_text for w in DESSERT_WORDS) or "sweet" in raw_tags or "dessert" in raw_tags:
        app_tags.add("Dessert")
    if any(w in full_text for w in SEAFOOD_WORDS) or "fish" in raw_tags or "seafood" in raw_tags:
        app_tags.add("Seafood")

    has_meat = any(w in full_text for w in MEAT_WORDS)
    has_seafood = "Seafood" in app_tags
    has_dairy_egg = any(w in full_text for w in DAIRY_EGG_WORDS)

    if "vegan" in raw_tags or "fasting" in raw_tags or (not has_meat and not has_seafood and not has_dairy_egg):
        app_tags.add("Vegan")
        app_tags.add("Vegetarian")
    elif "vegetarian" in raw_tags or "cheesefare" in raw_tags or (not has_meat and not has_seafood):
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
    ensure_repo_cloned()

    print("Loading existing recipe titles from Supabase to prevent duplicates...")
    existing_titles = fetch_existing_titles()
    print(f"Found {len(existing_titles)} existing recipes in Supabase.")

    files = sorted(glob.glob(os.path.join(REPO_DIR, "content", "*.md")))
    batch = []
    duplicates = 0
    skipped = 0

    for filepath in files:
        filename = os.path.basename(filepath).lower()
        if filename in ("_index.md", "example.md", "about.md"):
            continue

        recipe = parse_markdown_recipe(filepath)
        if not recipe:
            skipped += 1
            continue

        title_key = normalize_title_key(recipe["title"])
        if title_key in existing_titles:
            duplicates += 1
            continue

        existing_titles.add(title_key)
        batch.append(recipe)

    print(
        f"Ready to upload {len(batch)} new recipes "
        f"(skipped {duplicates} duplicates, {skipped} non-recipe/incomplete files)."
    )

    if not batch:
        print("No new recipes to upload.")
        return

    chunk_size = 50
    try:
        for i in range(0, len(batch), chunk_size):
            chunk = batch[i : i + chunk_size]
            supabase.table("recipes").insert(chunk).execute()
            print(f"Uploaded {min(i + chunk_size, len(batch))}/{len(batch)}")
    except APIError as e:
        if getattr(e, "code", None) == "42501":
            print(
                "\nPermission denied (42501): Make sure SUPABASE_SERVICE_KEY is set to your "
                "Supabase 'service_role' or 'sb_secret_...' key—not the public 'anon' key."
            )
            return
        raise

    print("Done! Based.Cooking recipes added to Supabase without duplicates.")


if __name__ == "__main__":
    main()