import os
import string
import time
import requests
from supabase import create_client, Client

# Initialize Supabase client
SUPABASE_URL = os.environ["SUPABASE_URL"]
SUPABASE_KEY = os.environ["SUPABASE_SERVICE_KEY"]
supabase: Client = create_client(SUPABASE_URL, SUPABASE_KEY)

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
    "steak", "ribs", "brisket", "meat"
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


def has_keyword(ingredients: list[str], keyword_set: set[str]) -> bool:
    """Checks if any normalized ingredient contains a keyword from the set."""
    for ing in ingredients:
        for kw in keyword_set:
            if kw in ing:
                return True
    return False


def auto_tag_recipe(category: str, normalized_ings: list[str]) -> list[str]:
    """Assigns Spicy, Savory, Vegan, Vegetarian, Seafood, and Dessert tags."""
    tags = set()
    cat_lower = (category or "").lower()

    # 1. Dessert vs. Savory
    if cat_lower == "dessert":
        tags.add("Dessert")
    else:
        tags.add("Savory")

    # 2. Seafood
    if cat_lower == "seafood" or has_keyword(normalized_ings, SEAFOOD_KEYWORDS):
        tags.add("Seafood")

    # 3. Spicy
    if has_keyword(normalized_ings, SPICY_KEYWORDS):
        tags.add("Spicy")

    # 4. Vegetarian & Vegan
    has_meat = has_keyword(normalized_ings, MEAT_KEYWORDS)
    has_seafood = "Seafood" in tags
    has_dairy_or_egg = has_keyword(normalized_ings, ANIMAL_BYPRODUCTS)

    if cat_lower == "vegan" or (not has_meat and not has_seafood and not has_dairy_or_egg):
        tags.add("Vegan")
        tags.add("Vegetarian")
    elif cat_lower == "vegetarian" or (not has_meat and not has_seafood):
        tags.add("Vegetarian")

    return sorted(list(tags))


def parse_meal(meal: dict) -> dict:
    """Converts a raw TheMealDB JSON object into our Supabase table schema."""
    display_ingredients = []
    normalized_ingredients = []

    # TheMealDB stores up to 20 ingredients in strIngredient1..20 & strMeasure1..20
    for i in range(1, 21):
        ing = (meal.get(f"strIngredient{i}") or "").strip()
        measure = (meal.get(f"strMeasure{i}") or "").strip()
        if ing:
            display_str = f"{measure} {ing}".strip() if measure else ing
            display_ingredients.append(display_str)
            normalized_ingredients.append(ing.lower())

    # Deduplicate normalized ingredients while preserving order
    normalized_ingredients = list(dict.fromkeys(normalized_ingredients))

    # Split instructions into clean step-by-step array
    raw_instructions = meal.get("strInstructions") or ""
    instructions = [
        step.strip()
        for step in raw_instructions.replace("\r\n", "\n").split("\n")
        if step.strip()
    ]

    tags = auto_tag_recipe(meal.get("strCategory"), normalized_ingredients)

    return {
        "title": meal["strMeal"].strip(),
        "region": meal.get("strArea") or "International",
        "tags": tags,
        "display_ingredients": display_ingredients,
        "normalized_ingredients": normalized_ingredients,
        "instructions": instructions,
        "image_url": meal.get("strMealThumb")
    }


def fetch_and_upload():
    all_recipes = []
    session = requests.Session()

    print("Fetching recipes from TheMealDB (A-Z)...")
    for letter in string.ascii_lowercase:
        url = f"https://www.themealdb.com/api/json/v1/1/search.php?f={letter}"
        meals = []

        for attempt in range(1, 4):
            try:
                response = session.get(url, timeout=30)
                response.raise_for_status()
                meals = response.json().get("meals") or []
                break
            except requests.RequestException as e:
                print(f"  Letter '{letter.upper()}' attempt {attempt} failed: {e}")
                if attempt < 3:
                    time.sleep(2 * attempt)  # Wait 2s, then 4s before retrying
                else:
                    print(f"  Skipping letter '{letter.upper()}' after 3 failed attempts.")

        for meal in meals:
            all_recipes.append(parse_meal(meal))

        print(f"  Letter '{letter.upper()}': found {len(meals)} recipes")
        time.sleep(0.5)

    print(f"\nTotal recipes prepared: {len(all_recipes)}")
    print("Uploading to Supabase in batches of 50...")

    batch_size = 50
    for i in range(0, len(all_recipes), batch_size):
        batch = all_recipes[i : i + batch_size]
        supabase.table("recipes").insert(batch).execute()
        print(f"  Uploaded {min(i + batch_size, len(all_recipes))} / {len(all_recipes)}")

    print("\nDone! Your recipes are live in Supabase.")


if __name__ == "__main__":
    fetch_and_upload()