import ast
import json
import os
import time
from datasets import load_dataset
from supabase import create_client, Client

# Initialize Supabase client
SUPABASE_URL = os.environ["SUPABASE_URL"]
SUPABASE_KEY = os.environ["SUPABASE_SERVICE_KEY"]
supabase: Client = create_client(SUPABASE_URL, SUPABASE_KEY)

TARGET_COUNT = 10_000
BATCH_SIZE = 200

# Keyword dictionaries for auto-tagging
SPICY_KEYWORDS = {
    "chili", "chilli", "cayenne", "jalapeno", "jalapeño", "habanero",
    "sriracha", "sambal", "red pepper flakes", "chili flakes", "hot sauce",
    "tabasco", "gochujang", "curry paste", "harissa", "chipotle", "paprika",
    "red chili", "green chili", "thai chili", "scotch bonnet"
}

MEAT_KEYWORDS = {
    "chicken", "beef", "pork", "lamb", "bacon", "sausage", "ham", "turkey",
    "duck", "veal", "venison", "prosciutto", "salami", "chorizo", "mince",
    "steak", "ribs", "brisket", "meat", "ground chuck", "meatball"
}

SEAFOOD_KEYWORDS = {
    "fish", "salmon", "tuna", "shrimp", "prawn", "crab", "lobster", "cod",
    "haddock", "mackerel", "sardine", "anchovy", "squid", "calamari",
    "octopus", "mussel", "clam", "oyster", "scallop", "tilapia", "trout"
}

ANIMAL_BYPRODUCTS = {
    "milk", "butter", "cheese", "cream", "egg", "eggs", "honey", "yogurt",
    "yoghurt", "ghee", "mayonnaise", "parmesan", "mozzarella", "cheddar",
    "feta", "ricotta", "gelatin", "whey", "buttermilk", "sour cream"
}

DESSERT_TITLE_KEYWORDS = {
    "cake", "cookie", "cookies", "brownie", "pie", "tart", "pudding",
    "ice cream", "fudge", "cupcake", "cheesecake", "muffin", "donut",
    "doughnut", "cobbler", "crisp", "truffle", "frosting", "mousse",
    "sorbet", "custard", "tiramisu", "baklava", "shortbread", "macaron"
}

REGION_RULES = {
    "Italian": {"pasta", "parmesan", "mozzarella", "ricotta", "risotto", "marinara", "pesto", "lasagna", "gnocchi", "italian"},
    "Mexican": {"tortilla", "salsa", "cilantro", "jalapeno", "jalapeño", "enchilada", "taco", "burrito", "quesadilla", "chipotle", "mexican"},
    "Chinese": {"soy sauce", "sesame oil", "hoisin", "bok choy", "five spice", "wok", "stir fry", "stir-fry", "dumpling", "chinese"},
    "Indian": {"garam masala", "turmeric", "cumin", "curry", "cardamom", "tandoori", "tikka", "masala", "naan", "paneer", "indian"},
    "Japanese": {"miso", "mirin", "teriyaki", "dashi", "nori", "wasabi", "ramen", "udon", "sake", "japanese"},
    "Thai": {"fish sauce", "lemongrass", "galangal", "thai basil", "pad thai", "coconut milk", "thai"},
    "Mediterranean": {"feta", "tahini", "hummus", "tzatziki", "couscous", "kalamata", "greek", "mediterranean"},
    "French": {"brie", "gruyere", "shallot", "dijon", "baguette", "quiche", "ratatouille", "french"},
}


def split_field(value, delimiter: str) -> list[str]:
    """Splits a delimited string field into a clean list of non-empty strings."""
    if not isinstance(value, str):
        return []
    return [item.strip() for item in value.split(delimiter) if item.strip()]


def parse_row(row: dict) -> dict | None:
    title = (row.get("title") or "").strip()
    display_ingredients = split_field(row.get("ingredients"), "<extra_id_99>")
    normalized_raw = split_field(row.get("available_ingredients"), ",")
    instructions = split_field(row.get("directions"), "<extra_id_99>")

    # Skip incomplete rows
    if not title or not display_ingredients or not normalized_raw or not instructions:
        return None

    normalized_ingredients = list(dict.fromkeys(ing.lower() for ing in normalized_raw))
    tags = auto_tag_recipe(title, normalized_ingredients)
    region = infer_region(title, normalized_ingredients)

    return {
        "title": title,
        "region": region,
        "tags": tags,
        "display_ingredients": display_ingredients,
        "normalized_ingredients": normalized_ingredients,
        "instructions": instructions,
        "image_url": None,  # RecipeNLG is text-only
    }


def has_keyword(items: list[str], keyword_set: set[str]) -> bool:
    for item in items:
        lower = item.lower()
        for kw in keyword_set:
            if kw in lower:
                return True
    return False


def infer_region(title: str, normalized_ings: list[str]) -> str:
    combined = [title.lower()] + normalized_ings
    for region, keywords in REGION_RULES.items():
        if has_keyword(combined, keywords):
            return region
    return "American / International"


def auto_tag_recipe(title: str, normalized_ings: list[str]) -> list[str]:
    tags = set()
    title_lower = title.lower()

    # 1. Dessert vs. Savory
    if any(kw in title_lower for kw in DESSERT_TITLE_KEYWORDS):
        tags.add("Dessert")
    else:
        tags.add("Savory")

    # 2. Seafood
    if has_keyword(normalized_ings, SEAFOOD_KEYWORDS):
        tags.add("Seafood")

    # 3. Spicy
    if has_keyword(normalized_ings, SPICY_KEYWORDS):
        tags.add("Spicy")

    # 4. Vegetarian & Vegan
    has_meat = has_keyword(normalized_ings, MEAT_KEYWORDS)
    has_seafood = "Seafood" in tags
    has_dairy_or_egg = has_keyword(normalized_ings, ANIMAL_BYPRODUCTS)

    if not has_meat and not has_seafood and not has_dairy_or_egg:
        tags.add("Vegan")
        tags.add("Vegetarian")
    elif not has_meat and not has_seafood:
        tags.add("Vegetarian")

    return sorted(list(tags))



def stream_and_upload():
    print(f"Streaming up to {TARGET_COUNT} recipes from Hugging Face...")
    dataset = load_dataset("EmTpro01/recipe-nlg-50k", split="train", streaming=True)

    batch = []
    uploaded = 0

    for row in dataset:
        recipe = parse_row(row)
        if not recipe:
            continue

        batch.append(recipe)

        if len(batch) >= BATCH_SIZE:
            supabase.table("recipes").insert(batch).execute()
            uploaded += len(batch)
            print(f"  Uploaded {uploaded} / {TARGET_COUNT}")
            batch = []
            time.sleep(0.1)  # Gentle pacing for Supabase free tier

        if uploaded >= TARGET_COUNT:
            break

    if batch and uploaded < TARGET_COUNT:
        remaining = batch[: TARGET_COUNT - uploaded]
        supabase.table("recipes").insert(remaining).execute()
        uploaded += len(remaining)
        print(f"  Uploaded {uploaded} / {TARGET_COUNT}")

    print(f"\nDone! {uploaded} RecipeNLG recipes are now live in Supabase.")


if __name__ == "__main__":
    stream_and_upload()