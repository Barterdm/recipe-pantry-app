import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  FlatList,
  ScrollView,
  ActivityIndicator,
  Platform,
  StatusBar,
  Modal,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Alert,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SplashScreen from 'expo-splash-screen';
import Constants from 'expo-constants';
import { supabase } from './supabase';

SplashScreen.preventAutoHideAsync();

type PantryItem = {
  name: string;
  lbs?: string;
  oz?: string;
};

type RecipeMatch = {
  id: string;
  title: string;
  region: string;
  course?: string;
  tags: string[];
  missing_ingredients: string[];
  missing_count: number;
  matched_count?: number;
};

type RecipeDetail = {
  id: string;
  title: string;
  region: string;
  course?: string;
  tags: string[];
  display_ingredients: string[];
  normalized_ingredients: string[];
  instructions: string[];
  image_url: string | null;
};

type BlockedRecipe = {
  id: string;
  title: string;
};

type DayOfWeek = 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday' | 'Sunday';

type WeeklyPlan = Record<DayOfWeek, RecipeMatch[]>;

type ActiveScreen = 'recipes' | 'pantry' | 'calendar' | 'add';
type MenuSection = 'course' | 'taste' | 'region' | 'favorites' | 'calendar' | 'donate' | null;

const ENABLE_TIP_JAR = false;

const TIP_TIERS = [
  { sku: 'pantry_pal_tip_2', label: '☕ Coffee', fallbackPrice: '$1.99' },
  { sku: 'pantry_pal_tip_5', label: '🥗 Lunch', fallbackPrice: '$4.99' },
  { sku: 'pantry_pal_tip_10', label: '🍗 Chef Feast', fallbackPrice: '$9.99' },
];

const PANTRY_STORAGE_KEY = '@recipe_pantry_items';
const FAVORITES_STORAGE_KEY = '@recipe_favorites';
const BLOCKED_STORAGE_KEY = '@recipe_blocked';
const CALENDAR_STORAGE_KEY = '@recipe_weekly_calendar';

const DAYS_OF_WEEK: DayOfWeek[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

const EMPTY_WEEKLY_PLAN: WeeklyPlan = {
  Monday: [],
  Tuesday: [],
  Wednesday: [],
  Thursday: [],
  Friday: [],
  Saturday: [],
  Sunday: [],
};

const DEFAULT_PANTRY: PantryItem[] = [
  { name: 'chicken', lbs: '1', oz: '0' },
  { name: 'garlic' },
  { name: 'onion' },
];

const DEFAULT_STAPLES = [
  'salt',
  'kosher salt',
  'sea salt',
  'salt and pepper',
  'pepper',
  'black pepper',
  'ground black pepper',
  'white pepper',
  'sugar',
  'flour',
  'all-purpose flour',
  'water',
  'cold water',
  'warm water',
  'hot water',
  'boiling water',
  'ice water',
];

const QUICK_ADD_ITEMS = ['chicken', 'garlic', 'onion', 'tomatoes', 'rice', 'eggs', 'pasta', 'beef', 'salmon', 'shrimp'];
const COURSE_OPTIONS = ['Main', 'Side', 'Sauce', 'Dessert'];
const TASTE_OPTIONS = ['Spicy', 'Savory', 'Vegan', 'Vegetarian', 'Seafood', 'Dessert'];

const MEAT_AND_SEAFOOD_KEYWORDS = [
  'chicken', 'beef', 'pork', 'lamb', 'bacon', 'sausage', 'ham', 'turkey',
  'duck', 'veal', 'venison', 'prosciutto', 'salami', 'chorizo', 'mince',
  'steak', 'ribs', 'brisket', 'meat', 'ground chuck', 'meatball',
  'fish', 'salmon', 'tuna', 'shrimp', 'prawn', 'crab', 'lobster', 'cod',
  'haddock', 'mackerel', 'sardine', 'anchovy', 'squid', 'calamari',
  'octopus', 'mussel', 'clam', 'oyster', 'scallop', 'tilapia', 'trout', 'seafood',
];

const isAlwaysStocked = (ingredient: string): boolean => {
  const lower = ingredient.toLowerCase().trim();
  if (DEFAULT_STAPLES.includes(lower)) return true;
  if (/\bsalt\b/.test(lower)) return true;
  if (
    /\bpepper(corn|corns)?\b/.test(lower) &&
    !/\b(bell|green|red|yellow|orange|sweet|hot|chili|chilli|jalapeno|jalapeño|cayenne|serrano|poblano|habanero|banana|ghost|ancho|chipotle|sichuan|szechuan)\b/.test(lower)
  ) {
    return true;
  }
  if (/\b(sugar|granulated sugar|white sugar|all-purpose flour|flour)\b/.test(lower)) {
    return true;
  }
  if (/\bwater\b/.test(lower)) return true;
  return false;
};

const stripStaplesFromMatch = (match: RecipeMatch): RecipeMatch => {
  const filteredMissing = (match.missing_ingredients || []).filter(
    (ing) => !isAlwaysStocked(ing)
  );
  return {
    ...match,
    missing_ingredients: filteredMissing,
    missing_count: filteredMissing.length,
  };
};

const isMeatOrSeafood = (name: string): boolean => {
  const lower = name.trim().toLowerCase();
  return MEAT_AND_SEAFOOD_KEYWORDS.some((kw) => lower.includes(kw));
};

const sanitizeWeight = (value: string): string => value.replace(/[^0-9]/g, '');

const getItemTotalOz = (item: PantryItem): number => {
  const lbs = parseInt(item.lbs || '0', 10) || 0;
  const oz = parseInt(item.oz || '0', 10) || 0;
  return lbs * 16 + oz;
};

const formatOz = (totalOz: number): string => {
  const rounded = Math.max(0, Math.round(totalOz));
  const lbs = Math.floor(rounded / 16);
  const oz = rounded % 16;
  if (lbs > 0 && oz > 0) return `${lbs} lb ${oz} oz`;
  if (lbs > 0) return `${lbs} lb`;
  return `${oz} oz`;
};

const parseAmountNumber = (raw: string): number => {
  const cleaned = raw.trim();
  const mixed = cleaned.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) {
    return parseInt(mixed[1], 10) + parseInt(mixed[2], 10) / parseInt(mixed[3], 10);
  }
  const frac = cleaned.match(/^(\d+)\/(\d+)$/);
  if (frac) {
    return parseInt(frac[1], 10) / parseInt(frac[2], 10);
  }
  return parseFloat(cleaned) || 0;
};

const parseWeightInOz = (ingredientLine: string): number | null => {
  const lower = ingredientLine.toLowerCase();
  const match = lower.match(
    /(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)\s*(lbs?\.?|pounds?|oz\.?|ounces?|kg|kilograms?|g|grams?)\b/
  );
  if (!match) return null;

  const amount = parseAmountNumber(match[1]);
  const unit = match[2];

  if (unit.startsWith('lb') || unit.startsWith('pound')) return Math.round(amount * 16);
  if (unit.startsWith('oz') || unit.startsWith('ounce')) return Math.round(amount);
  if (unit.startsWith('kg') || unit.startsWith('kilogram')) return Math.round(amount * 35.274);
  if (unit === 'g' || unit.startsWith('gram')) return Math.round(amount / 28.3495);
  return null;
};

const normalizeIngredientLine = (line: string): string => {
  return line
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/^[\d\s/.,-]+/, '')
    .replace(
      /^(cups?|tbsp\.?|tablespoons?|tsp\.?|teaspoons?|lbs?\.?|pounds?|oz\.?|ounces?|cloves?|cans?|packages?|slices?|pinch|dash|g|grams?|kg|ml|liters?|bunch|head|sprigs?|stalks?)\s+/i,
      ''
    )
    .replace(/^of\s+/i, '')
    .split(',')[0]
    .trim();
};

const validateRecipeSubmission = (
  title: string,
  ingredients: string[],
  instructions: string[]
): string | null => {
  if (!title.trim()) {
    return 'Please enter a recipe title.';
  }
  if (ingredients.length === 0) {
    return 'Please enter at least one ingredient.';
  }

  for (const ing of ingredients) {
    if (!/\d/.test(ing)) {
      return `Ingredient "${ing}" must include a quantity (e.g., "1 lb chicken" or "2 tbsp olive oil").`;
    }
  }

  if (instructions.length === 0) {
    return 'Please enter at least one instruction step.';
  }

  const combinedSteps = instructions.join(' ');
  const hasTemp =
    /(\d{2,3}\s*°?\s*[fc]\b|degrees|low heat|medium-low heat|medium heat|medium-high heat|high heat|simmer|boil|broil)/i.test(
      combinedSteps
    );
  if (!hasTemp) {
    return 'Instructions must specify a cooking temperature or heat level (e.g., "375°F", "180°C", or "medium heat").';
  }

  const hasTime =
    /(\d+[\s-]*(sec|second|min|minute|hr|hour)s?\b|\b(half\s+(an\s+)?hour|one\s+hour|two\s+hours|three\s+hours|ten\s+minutes|fifteen\s+minutes|twenty\s+minutes|thirty\s+minutes|forty-five\s+minutes)\b|\b\d+:\d{2}\b)/i.test(
      combinedSteps
    );
  if (!hasTime) {
    return 'Instructions must specify a cooking time (e.g., "15 minutes" or "1 hour").';
  }

  return null;
};

export default function App() {
  const [activeScreen, setActiveScreen] = useState<ActiveScreen>('recipes');
  const [menuOpen, setMenuOpen] = useState(false);
  const [expandedSection, setExpandedSection] = useState<MenuSection>(null);

  const [inputText, setInputText] = useState('');
  const [inputLbs, setInputLbs] = useState('');
  const [inputOz, setInputOz] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [pantry, setPantry] = useState<PantryItem[]>(DEFAULT_PANTRY);
  const [storageLoaded, setStorageLoaded] = useState(false);
  const [showSplashOverlay, setShowSplashOverlay] = useState(true);
  const [minSplashElapsed, setMinSplashElapsed] = useState(false);

  const [regions, setRegions] = useState<string[]>([]);
  const [selectedCourse, setSelectedCourse] = useState<string | null>(null);
  const [selectedRegion, setSelectedRegion] = useState<string | null>(null);
  const [favorites, setFavorites] = useState<RecipeMatch[]>([]);
  const [blockedRecipes, setBlockedRecipes] = useState<BlockedRecipe[]>([]);
  const [weeklyPlan, setWeeklyPlan] = useState<WeeklyPlan>(EMPTY_WEEKLY_PLAN);

  // Floating Spyglass Ingredient Search State
  const [ingredientSearchModalVisible, setIngredientSearchModalVisible] = useState(false);
  const [ingredientQueryInput, setIngredientQueryInput] = useState('');
  const [ingredientQuerySuggestions, setIngredientQuerySuggestions] = useState<string[]>([]);
  const [activeIngredientQuery, setActiveIngredientQuery] = useState<string | null>(null);

  // Add Recipe Form State (submits to Supabase)
  const [newTitle, setNewTitle] = useState('');
  const [newCourse, setNewCourse] = useState<string>('Main');
  const [newRegion, setNewRegion] = useState('');
  const [newTags, setNewTags] = useState<string[]>(['Savory']);
  const [newIngredientsText, setNewIngredientsText] = useState('');
  const [newInstructionsText, setNewInstructionsText] = useState('');
  const [submittingRecipe, setSubmittingRecipe] = useState(false);
  const addScrollRef = useRef<ScrollView>(null);

  // Google Play Billing Tip Jar State
  const [tipPrices, setTipPrices] = useState<Record<string, string>>({});
  const [iapAvailable, setIapAvailable] = useState(false);
  const [purchasingSku, setPurchasingSku] = useState<string | null>(null);

  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [recipes, setRecipes] = useState<RecipeMatch[]>([]);
  const [loading, setLoading] = useState(false);
  const [randomLoading, setRandomLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  // Recipe Detail Modal & About/Credits Modal state
  const [modalVisible, setModalVisible] = useState(false);
  const [creditsModalVisible, setCreditsModalVisible] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedMatch, setSelectedMatch] = useState<RecipeMatch | null>(null);
  const [recipeDetail, setRecipeDetail] = useState<RecipeDetail | null>(null);

  const pantryNames = useMemo(() => pantry.map((item) => item.name), [pantry]);
  const activeFilterCount =
    (selectedCourse ? 1 : 0) + (selectedRegion ? 1 : 0) + selectedTags.length;
  const showAddWeightInputs = isMeatOrSeafood(inputText);

  const totalPlannedMeals = useMemo(
    () => DAYS_OF_WEEK.reduce((sum, day) => sum + weeklyPlan[day].length, 0),
    [weeklyPlan]
  );

  // Evaluate meat/seafood requirements for the "Make" button
  const makeAnalysis = useMemo(() => {
    if (!recipeDetail) {
      return { canMake: false, deductions: {} as Record<string, number>, shortageReason: '' };
    }

    const deductions: Record<string, number> = {};
    const shortages: string[] = [];

    for (const line of recipeDetail.display_ingredients || []) {
      if (!isMeatOrSeafood(line)) continue;

      const lowerLine = line.toLowerCase();
      const matchedItem = pantry.find(
        (p) =>
          isMeatOrSeafood(p.name) &&
          (lowerLine.includes(p.name.toLowerCase()) || p.name.toLowerCase().includes(lowerLine))
      );

      const requiredOz = parseWeightInOz(line);

      if (!matchedItem) {
        shortages.push(`Missing ${line}`);
        continue;
      }

      if (requiredOz !== null && requiredOz > 0) {
        deductions[matchedItem.name] = (deductions[matchedItem.name] || 0) + requiredOz;
      }
    }

    for (const [itemName, neededOz] of Object.entries(deductions)) {
      const pantryItem = pantry.find((p) => p.name === itemName);
      const availableOz = pantryItem ? getItemTotalOz(pantryItem) : 0;
      if (availableOz < neededOz) {
        shortages.push(
          `Need ${formatOz(neededOz)} ${itemName} (have ${formatOz(availableOz)})`
        );
      }
    }

    return {
      canMake: shortages.length === 0,
      deductions,
      shortageReason: shortages[0] || '',
    };
  }, [recipeDetail, pantry]);

  const fetchRegions = async () => {
    const regionsRes = await supabase.rpc('get_regions');
    if (!regionsRes.error && regionsRes.data) {
      setRegions(regionsRes.data.map((r: { region: string }) => r.region));
    }
  };

  // Load saved pantry, favorites, blocked list, weekly calendar, and regions on startup
  useEffect(() => {
    const loadInitialData = async () => {
      try {
        const [savedPantry, savedFavorites, savedBlocked, savedCalendar] = await Promise.all([
          AsyncStorage.getItem(PANTRY_STORAGE_KEY),
          AsyncStorage.getItem(FAVORITES_STORAGE_KEY),
          AsyncStorage.getItem(BLOCKED_STORAGE_KEY),
          AsyncStorage.getItem(CALENDAR_STORAGE_KEY),
          fetchRegions(),
        ]);

        if (savedPantry !== null) {
          const parsed = JSON.parse(savedPantry);
          if (Array.isArray(parsed)) {
            const normalized: PantryItem[] = parsed.map((entry) =>
              typeof entry === 'string' ? { name: entry } : entry
            );
            setPantry(normalized);
          }
        }
        if (savedFavorites !== null) setFavorites(JSON.parse(savedFavorites));
        if (savedBlocked !== null) setBlockedRecipes(JSON.parse(savedBlocked));
        if (savedCalendar !== null) {
          const parsedCal = JSON.parse(savedCalendar);
          setWeeklyPlan({ ...EMPTY_WEEKLY_PLAN, ...parsedCal });
        }
      } catch (err) {
        console.error('Failed to load initial data:', err);
      } finally {
        setStorageLoaded(true);
      }
    };
    loadInitialData();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setMinSplashElapsed(true), 1500);
    return () => clearTimeout(timer);
  }, []);

  // Dismiss the full-screen pantry splash once saved data loads and 1.5s has elapsed
  useEffect(() => {
    if (storageLoaded && minSplashElapsed) {
      SplashScreen.hideAsync().catch(() => {});
      setShowSplashOverlay(false);
    }
  }, [storageLoaded, minSplashElapsed]);

  // Initialize Google Play Billing for the Tip Jar when enabled (skipped in non-trader mode & Expo Go)
  useEffect(() => {
    if (!ENABLE_TIP_JAR) {
      setIapAvailable(false);
      return;
    }

    const isExpoGo =
      Constants.appOwnership === 'expo' || Constants.executionEnvironment === 'storeClient';
    if (isExpoGo) {
      setIapAvailable(false);
      return;
    }

    let purchaseUpdateSub: { remove: () => void } | null = null;
    let purchaseErrorSub: { remove: () => void } | null = null;
    let iapModule: any = null;

    const setupBilling = async () => {
      try {
        iapModule = require('react-native-iap');
        await iapModule.initConnection();
        setIapAvailable(true);

        const skus = TIP_TIERS.map((t) => t.sku);
        const products = await iapModule.getProducts({ skus });
        const priceMap: Record<string, string> = {};
        for (const prod of products || []) {
          if (prod.productId && prod.localizedPrice) {
            priceMap[prod.productId] = prod.localizedPrice;
          }
        }
        setTipPrices(priceMap);

        purchaseUpdateSub = iapModule.purchaseUpdatedListener(async (purchase: any) => {
          if (purchase?.transactionReceipt || purchase?.purchaseToken) {
            await iapModule.finishTransaction({ purchase, isConsumable: true });
            setPurchasingSku(null);
            Alert.alert('Thank You!', 'Your tip helps keep Pantry Pal growing.');
          }
        });

        purchaseErrorSub = iapModule.purchaseErrorListener((err: any) => {
          setPurchasingSku(null);
          if (err?.code !== 'E_USER_CANCELLED') {
            Alert.alert('Purchase Incomplete', err?.message || 'Unable to complete tip.');
          }
        });
      } catch {
        setIapAvailable(false);
      }
    };

    setupBilling();

    return () => {
      purchaseUpdateSub?.remove();
      purchaseErrorSub?.remove();
      try {
        iapModule?.endConnection?.();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, []);

  // Persist pantry
  useEffect(() => {
    if (!storageLoaded) return;
    AsyncStorage.setItem(PANTRY_STORAGE_KEY, JSON.stringify(pantry)).catch((err) =>
      console.error('Failed to save pantry:', err)
    );
  }, [pantry, storageLoaded]);

  // Persist favorites
  useEffect(() => {
    if (!storageLoaded) return;
    AsyncStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favorites)).catch((err) =>
      console.error('Failed to save favorites:', err)
    );
  }, [favorites, storageLoaded]);

  // Persist blocked recipes
  useEffect(() => {
    if (!storageLoaded) return;
    AsyncStorage.setItem(BLOCKED_STORAGE_KEY, JSON.stringify(blockedRecipes)).catch((err) =>
      console.error('Failed to save blocked recipes:', err)
    );
  }, [blockedRecipes, storageLoaded]);

  // Persist 7-day calendar
  useEffect(() => {
    if (!storageLoaded) return;
    AsyncStorage.setItem(CALENDAR_STORAGE_KEY, JSON.stringify(weeklyPlan)).catch((err) =>
      console.error('Failed to save weekly calendar:', err)
    );
  }, [weeklyPlan, storageLoaded]);

  // Debounced autocomplete query for My Pantry
  useEffect(() => {
    const trimmed = inputText.trim().toLowerCase();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }

    const timer = setTimeout(async () => {
      const { data, error } = await supabase.rpc('search_ingredients', {
        search_term: trimmed,
      });

      if (!error && data) {
        const filtered = data
          .map((row: { name: string }) => row.name)
          .filter((name: string) => !pantryNames.includes(name));
        setSuggestions(filtered);
      }
    }, 200);

    return () => clearTimeout(timer);
  }, [inputText, pantryNames]);

  // Debounced autocomplete query for Floating Ingredient Search Modal
  useEffect(() => {
    if (!ingredientSearchModalVisible) return;
    const trimmed = ingredientQueryInput.trim().toLowerCase();
    if (trimmed.length < 2) {
      setIngredientQuerySuggestions([]);
      return;
    }

    const timer = setTimeout(async () => {
      const { data, error } = await supabase.rpc('search_ingredients', {
        search_term: trimmed,
      });

      if (!error && data) {
        setIngredientQuerySuggestions(data.map((row: { name: string }) => row.name));
      }
    }, 200);

    return () => clearTimeout(timer);
  }, [ingredientQueryInput, ingredientSearchModalVisible]);

  const closeMenu = () => {
    setMenuOpen(false);
    setExpandedSection(null);
  };

  const toggleMenuSection = (section: MenuSection) => {
    setExpandedSection((prev) => (prev === section ? null : section));
  };

  const handleSendTip = async (sku: string) => {
    if (!ENABLE_TIP_JAR || !iapAvailable) {
      Alert.alert(
        'Google Play Preview',
        'In-app tips use Google Play Billing and will activate once installed from your EAS build or Google Play.'
      );
      return;
    }

    try {
      setPurchasingSku(sku);
      const iapModule = require('react-native-iap');
      await iapModule.requestPurchase({ skus: [sku] });
    } catch (err: any) {
      setPurchasingSku(null);
      if (err?.code !== 'E_USER_CANCELLED') {
        Alert.alert('Could Not Start Tip', err?.message || 'Please try again.');
      }
    }
  };

  const addIngredient = (rawName: string, lbs?: string, oz?: string) => {
    const cleaned = rawName.trim().toLowerCase();
    if (cleaned && !pantryNames.includes(cleaned)) {
      const newItem: PantryItem = isMeatOrSeafood(cleaned)
        ? {
            name: cleaned,
            lbs: sanitizeWeight(lbs ?? inputLbs),
            oz: sanitizeWeight(oz ?? inputOz),
          }
        : { name: cleaned };
      setPantry([newItem, ...pantry]);
    }
    setInputText('');
    setInputLbs('');
    setInputOz('');
    setSuggestions([]);
  };

  const updateWeight = (itemName: string, field: 'lbs' | 'oz', value: string) => {
    const cleaned = sanitizeWeight(value);
    setPantry((prev) =>
      prev.map((item) =>
        item.name === itemName ? { ...item, [field]: cleaned } : item
      )
    );
  };

  const removeIngredient = (itemName: string) => {
    setPantry((prev) => prev.filter((i) => i.name !== itemName));
  };

  const confirmClearPantry = () => {
    Alert.alert('Clear Pantry', 'Remove all ingredients from your pantry?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear All', style: 'destructive', onPress: () => setPantry([]) },
    ]);
  };

  const toggleNewRecipeTag = (tag: string) => {
    setNewTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  // Validate and save recipe directly to Supabase with timeout protection
  const handleSaveRecipeToSupabase = async () => {
    const title = newTitle.trim();
    const region = newRegion.trim() || 'Homemade';
    const displayIngredients = newIngredientsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const instructions = newInstructionsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    const validationError = validateRecipeSubmission(title, displayIngredients, instructions);
    if (validationError) {
      Alert.alert('Recipe Check Failed', validationError);
      return;
    }

    const normalizedIngredients = Array.from(
      new Set(displayIngredients.map(normalizeIngredientLine).filter(Boolean))
    );

    setSubmittingRecipe(true);
    try {
      const rpcPromise = supabase.rpc('submit_community_recipe', {
        p_title: title,
        p_region: region,
        p_tags: newTags.length > 0 ? newTags : ['Savory'],
        p_display_ingredients: displayIngredients,
        p_normalized_ingredients: normalizedIngredients,
        p_instructions: instructions,
        p_course: newCourse,
      });

      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                'Request timed out after 12 seconds. Check your internet connection or Supabase project status.'
              )
            ),
          12000
        )
      );

      const { error } = await Promise.race([rpcPromise, timeoutPromise]);

      if (error) {
        console.error('submit_community_recipe RPC error:', error);
        Alert.alert('Could Not Save Recipe', error.message);
        return;
      }

      setNewTitle('');
      setNewCourse('Main');
      setNewRegion('');
      setNewTags(['Savory']);
      setNewIngredientsText('');
      setNewInstructionsText('');
      Keyboard.dismiss();

      await fetchRegions();
      Alert.alert(
        'Saved to Database',
        `"${title}" (${newCourse}) passed validation and is now live in the recipe database.`
      );
      setActiveScreen('recipes');
      searchRecipes();
    } catch (err: any) {
      console.error('handleSaveRecipeToSupabase exception:', err);
      Alert.alert('Save Failed', err?.message || 'Network error while contacting Supabase.');
    } finally {
      setSubmittingRecipe(false);
    }
  };

  // 7-Day Calendar Assignment & Removal
  const toggleRecipeOnDay = (day: DayOfWeek, recipe: RecipeMatch) => {
    setWeeklyPlan((prev) => {
      const exists = prev[day].some((r) => r.id === recipe.id);
      const updatedDay = exists
        ? prev[day].filter((r) => r.id !== recipe.id)
        : [...prev[day], recipe];
      return { ...prev, [day]: updatedDay };
    });
  };

  const removeRecipeFromDay = (day: DayOfWeek, recipeId: string) => {
    setWeeklyPlan((prev) => ({
      ...prev,
      [day]: prev[day].filter((r) => r.id !== recipeId),
    }));
  };

  const confirmClearWeek = () => {
    Alert.alert('Clear 7-Day Calendar', 'Remove all scheduled recipes from this week?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear Week', style: 'destructive', onPress: () => setWeeklyPlan(EMPTY_WEEKLY_PLAN) },
    ]);
  };

  const handleMakeRecipe = () => {
    if (!makeAnalysis.canMake) return;

    const entries = Object.entries(makeAnalysis.deductions);
    if (entries.length === 0) return;

    const summaryLines: string[] = [];

    setPantry((prev) =>
      prev
        .map((item) => {
          const deductOz = makeAnalysis.deductions[item.name];
          if (!deductOz) return item;

          const remainingOz = Math.max(0, getItemTotalOz(item) - deductOz);
          if (remainingOz === 0) {
            summaryLines.push(`${item.name}: -${formatOz(deductOz)} (used up & removed)`);
            return null;
          }
          const newLbs = Math.floor(remainingOz / 16);
          const newOz = remainingOz % 16;
          summaryLines.push(`${item.name}: -${formatOz(deductOz)} (${formatOz(remainingOz)} left)`);
          return { ...item, lbs: String(newLbs), oz: String(newOz) };
        })
        .filter((item): item is PantryItem => item !== null)
    );

    Alert.alert('Pantry Updated', summaryLines.join('\n'));
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const clearAllFilters = () => {
    setSelectedCourse(null);
    setSelectedRegion(null);
    setSelectedTags([]);
  };

  const isFavorite = (recipeId: string) => favorites.some((fav) => fav.id === recipeId);

  const toggleFavorite = (recipe: RecipeMatch) => {
    setFavorites((prev) => {
      const exists = prev.some((fav) => fav.id === recipe.id);
      return exists ? prev.filter((fav) => fav.id !== recipe.id) : [recipe, ...prev];
    });
  };

  const confirmBlockRecipe = (recipe: { id: string; title: string }) => {
    Alert.alert(
      'Block Recipe',
      `Hide "${recipe.title}" from all future searches and lists?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block',
          style: 'destructive',
          onPress: () => {
            setBlockedRecipes((prev) =>
              prev.some((b) => b.id === recipe.id)
                ? prev
                : [{ id: recipe.id, title: recipe.title }, ...prev]
            );
            setRecipes((prev) => prev.filter((r) => r.id !== recipe.id));
            setFavorites((prev) => prev.filter((f) => f.id !== recipe.id));
            if (selectedMatch?.id === recipe.id) {
              closeRecipeDetail();
            }
          },
        },
      ]
    );
  };

  const unblockRecipe = (recipeId: string) => {
    setBlockedRecipes((prev) => prev.filter((b) => b.id !== recipeId));
  };

  const searchRecipes = async (overrideRegion?: string | null) => {
    Keyboard.dismiss();
    closeMenu();
    setActiveIngredientQuery(null);
    setLoading(true);
    setHasSearched(true);

    try {
      const regionToUse = overrideRegion !== undefined ? overrideRegion : selectedRegion;
      const excludedIds = blockedRecipes.map((b) => b.id);
      const effectivePantry = Array.from(new Set([...pantryNames, ...DEFAULT_STAPLES]));

      const { data, error } = await supabase.rpc('match_recipes', {
        user_pantry: effectivePantry,
        filter_region: regionToUse,
        filter_tags: selectedTags.length > 0 ? selectedTags : null,
        excluded_ids: excludedIds,
        filter_course: selectedCourse,
      });

      if (error) {
        console.error('Supabase RPC Error:', error);
        Alert.alert(
          'Search Error',
          `${error.message}${error.hint ? `\n\nHint: ${error.hint}` : ''}`
        );
        setRecipes([]);
      } else {
        const cleaned = (data || [])
          .map(stripStaplesFromMatch)
          .sort((a: RecipeMatch, b: RecipeMatch) => a.missing_count - b.missing_count);
        setRecipes(cleaned);
      }
    } catch (err: any) {
      console.error('searchRecipes exception:', err);
      Alert.alert('Network Error', err?.message || 'Unable to reach Supabase.');
      setRecipes([]);
    } finally {
      setLoading(false);
    }
  };

  // Search recipes containing a requested ingredient, sorted by most items already in My Pantry
  const searchRecipesByIngredient = async (rawIngredient?: string) => {
    const term = (rawIngredient ?? ingredientQueryInput).trim();
    if (!term) {
      Alert.alert('Enter an Ingredient', 'Type an ingredient name to search recipes.');
      return;
    }

    Keyboard.dismiss();
    closeMenu();
    setIngredientSearchModalVisible(false);
    setIngredientQueryInput(term);
    setActiveIngredientQuery(term);
    setLoading(true);
    setHasSearched(true);

    try {
      const excludedIds = blockedRecipes.map((b) => b.id);
      const effectivePantry = Array.from(new Set([...pantryNames, ...DEFAULT_STAPLES]));

      const { data, error } = await supabase.rpc('search_recipes_by_ingredient', {
        search_ingredient: term,
        user_pantry: effectivePantry,
        filter_region: selectedRegion,
        filter_tags: selectedTags.length > 0 ? selectedTags : null,
        excluded_ids: excludedIds,
        filter_course: selectedCourse,
      });

      if (error) {
        console.error('search_recipes_by_ingredient RPC error:', error);
        Alert.alert(
          'Ingredient Search Error',
          `${error.message}${error.hint ? `\n\nHint: ${error.hint}` : ''}`
        );
        setRecipes([]);
      } else {
        const cleaned = (data || [])
          .map(stripStaplesFromMatch)
          .sort((a: RecipeMatch, b: RecipeMatch) => {
            const matchDiff = (b.matched_count ?? 0) - (a.matched_count ?? 0);
            if (matchDiff !== 0) return matchDiff;
            return a.missing_count - b.missing_count;
          });
        setRecipes(cleaned);
      }
    } catch (err: any) {
      console.error('searchRecipesByIngredient exception:', err);
      Alert.alert('Network Error', err?.message || 'Unable to reach Supabase.');
      setRecipes([]);
    } finally {
      setLoading(false);
    }
  };

  const handleSelectCourse = (course: string | null) => {
    setSelectedCourse(course);
    setExpandedSection(null);
  };

  const handleSelectRegion = (region: string | null) => {
    setSelectedRegion(region);
    setExpandedSection(null);
  };

  // Strictly pulls a random recipe from the 'Main' course filter
  const handleRandomRecipe = async () => {
    Keyboard.dismiss();
    closeMenu();
    setRandomLoading(true);

    try {
      const excludedIds = blockedRecipes.map((b) => b.id);
      const effectivePantry = Array.from(new Set([...pantryNames, ...DEFAULT_STAPLES]));

      const { data, error } = await supabase.rpc('get_random_recipe', {
        user_pantry: effectivePantry,
        filter_region: selectedRegion,
        filter_tags: selectedTags.length > 0 ? selectedTags : null,
        max_missing: 2,
        excluded_ids: excludedIds,
        filter_course: 'Main',
      });

      if (error) {
        console.error('Random recipe error:', error);
        Alert.alert('Random Main Error', error.message);
        return;
      }

      if (!data || data.length === 0) {
        Alert.alert(
          'No Main Dish Matches',
          'No unblocked Main dishes found with 2 or fewer missing ingredients. Try adding more pantry items or clearing a filter.'
        );
        return;
      }

      openRecipeDetail(stripStaplesFromMatch(data[0]));
    } catch (err: any) {
      console.error('handleRandomRecipe exception:', err);
      Alert.alert('Network Error', err?.message || 'Unable to reach Supabase.');
    } finally {
      setRandomLoading(false);
    }
  };

  const openRecipeDetail = async (match: RecipeMatch) => {
    closeMenu();
    setSelectedMatch(match);
    setRecipeDetail(null);
    setModalVisible(true);
    setDetailLoading(true);

    try {
      const { data, error } = await supabase
        .from('recipes')
        .select('*')
        .eq('id', match.id)
        .single();

      if (error) {
        console.error('Error fetching recipe details:', error);
        Alert.alert('Could Not Load Recipe', error.message);
      } else {
        setRecipeDetail(data);
      }
    } catch (err: any) {
      console.error('openRecipeDetail exception:', err);
      Alert.alert('Network Error', err?.message || 'Unable to load recipe details.');
    } finally {
      setDetailLoading(false);
    }
  };

  const closeRecipeDetail = () => {
    setModalVisible(false);
    setSelectedMatch(null);
    setRecipeDetail(null);
  };

  const isIngredientMissing = (displayIngredient: string): boolean => {
    if (isAlwaysStocked(displayIngredient)) return false;
    const lower = displayIngredient.toLowerCase();
    return !pantryNames.some((item) => {
      const escaped = item.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (!escaped) return false;
      return new RegExp(`\\b${escaped}\\b`).test(lower);
    });
  };

  const renderRecipeCard = ({ item }: { item: RecipeMatch }) => {
    const bookmarked = isFavorite(item.id);
    const safeTags = Array.isArray(item.tags) ? item.tags : [];
    const safeMissing = Array.isArray(item.missing_ingredients) ? item.missing_ingredients : [];
    const assignedDays = DAYS_OF_WEEK.filter((d) =>
      weeklyPlan[d].some((planned) => planned.id === item.id)
    );

    return (
      <TouchableOpacity
        style={styles.card}
        activeOpacity={0.75}
        onPress={() => openRecipeDetail(item)}
      >
        <View style={styles.cardHeader}>
          <Text style={styles.cardTitle}>{item.title || 'Untitled Recipe'}</Text>
          <View style={styles.cardActions}>
            <TouchableOpacity
              style={styles.iconBtn}
              onPress={() => toggleFavorite(item)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={[styles.bookmarkIcon, bookmarked && styles.bookmarkIconActive]}>
                {bookmarked ? '★' : '☆'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.iconBtn}
              onPress={() => confirmBlockRecipe(item)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={styles.blockIcon}>⊘</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.metaRow}>
          {!!item.course && (
            <Text style={styles.courseBadge}>{item.course}</Text>
          )}
          <Text style={styles.regionBadge}>{item.region || 'General'}</Text>
          {assignedDays.length > 0 && (
            <Text style={styles.plannedBadge}>
              📅 {assignedDays.map((d) => d.slice(0, 3)).join(', ')}
            </Text>
          )}
          <Text style={styles.tagsText} numberOfLines={1}>
            {safeTags.join(' • ')}
          </Text>
        </View>

        <View style={styles.cardBottomRow}>
          {typeof item.matched_count === 'number' && (
            <View style={styles.matchedCountPill}>
              <Text style={styles.matchedCountText}>
                {item.matched_count} in Pantry
              </Text>
            </View>
          )}

          {item.missing_count === 0 ? (
            <View style={styles.readyPill}>
              <Text style={styles.readyBadge}>✓ Ready to Cook (0 missing)</Text>
            </View>
          ) : (
            <Text style={[styles.missingText, { flex: 1 }]} numberOfLines={2}>
              Missing {item.missing_count}: {safeMissing.slice(0, 4).join(', ')}
              {item.missing_count > 4 ? '...' : ''}
            </Text>
          )}
        </View>
      </TouchableOpacity>
    );
  };

  if (showSplashOverlay) {
    return (
      <View style={styles.fullSplashContainer}>
        <StatusBar barStyle="light-content" backgroundColor="#4e3624" />
        <Image
          source={require('./assets/splash.png')}
          style={styles.fullSplashImage}
          resizeMode="contain"
          onLoadEnd={() => {
            SplashScreen.hideAsync().catch(() => {});
          }}
        />
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'android' ? 24 : 0}
      >
        <View style={styles.content}>
          {activeScreen === 'recipes' && (
            /* ================= RECIPES SCREEN ================= */
            <>
              <View style={styles.topHeaderRow}>
                <View style={styles.headerLeft}>
                  <TouchableOpacity
                    style={[
                      styles.hamburgerBtn,
                      (menuOpen || activeFilterCount > 0) && styles.hamburgerBtnActive,
                    ]}
                    onPress={() => {
                      setMenuOpen((prev) => !prev);
                      setExpandedSection(null);
                    }}
                  >
                    <Text
                      style={[
                        styles.hamburgerIcon,
                        (menuOpen || activeFilterCount > 0) && styles.hamburgerIconActive,
                      ]}
                    >
                      ☰
                    </Text>
                    {activeFilterCount > 0 && (
                      <View style={styles.filterBadge}>
                        <Text style={styles.filterBadgeText}>{activeFilterCount}</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                  <Text style={styles.header}>Recipes</Text>
                </View>

                <TouchableOpacity
                  style={styles.pantryPillBtn}
                  onPress={() => {
                    closeMenu();
                    setActiveScreen('pantry');
                  }}
                >
                  <Text style={styles.pantryPillText}>
                    Pantry: {pantry.length} →
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Triple-Line Context Menu Dropdown */}
              {menuOpen && (
                <View style={styles.contextMenu}>
                  {/* 1. Course Dropdown (Main / Side / Sauce / Dessert) */}
                  <TouchableOpacity
                    style={styles.contextRow}
                    onPress={() => toggleMenuSection('course')}
                  >
                    <Text style={styles.contextRowTitle} numberOfLines={1}>
                      Course: {selectedCourse ? selectedCourse : 'All'}
                    </Text>
                    <Text style={styles.contextRowChevron}>
                      {expandedSection === 'course' ? '▴' : '▾'}
                    </Text>
                  </TouchableOpacity>
                  {expandedSection === 'course' && (
                    <View style={styles.subDropdown}>
                      <TouchableOpacity
                        style={[
                          styles.subItem,
                          selectedCourse === null && styles.subItemActive,
                        ]}
                        onPress={() => handleSelectCourse(null)}
                      >
                        <Text
                          style={[
                            styles.subItemText,
                            selectedCourse === null && styles.subItemTextActive,
                          ]}
                        >
                          {selectedCourse === null ? '✓  ' : '○  '}All Courses
                        </Text>
                      </TouchableOpacity>
                      {COURSE_OPTIONS.map((course) => {
                        const active = selectedCourse === course;
                        return (
                          <TouchableOpacity
                            key={course}
                            style={[styles.subItem, active && styles.subItemActive]}
                            onPress={() => handleSelectCourse(course)}
                          >
                            <Text style={[styles.subItemText, active && styles.subItemTextActive]}>
                              {active ? '✓  ' : '○  '}{course}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  )}

                  {/* 2. Taste Dropdown */}
                  <TouchableOpacity
                    style={styles.contextRow}
                    onPress={() => toggleMenuSection('taste')}
                  >
                    <Text style={styles.contextRowTitle}>
                      Taste {selectedTags.length > 0 ? `(${selectedTags.length})` : ''}
                    </Text>
                    <Text style={styles.contextRowChevron}>
                      {expandedSection === 'taste' ? '▴' : '▾'}
                    </Text>
                  </TouchableOpacity>
                  {expandedSection === 'taste' && (
                    <View style={styles.subDropdown}>
                      {TASTE_OPTIONS.map((tag) => {
                        const active = selectedTags.includes(tag);
                        return (
                          <TouchableOpacity
                            key={tag}
                            style={[styles.subItem, active && styles.subItemActive]}
                            onPress={() => toggleTag(tag)}
                          >
                            <Text style={[styles.subItemText, active && styles.subItemTextActive]}>
                              {active ? '✓  ' : '○  '}{tag}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  )}

                  {/* 3. Region Dropdown */}
                  <TouchableOpacity
                    style={styles.contextRow}
                    onPress={() => toggleMenuSection('region')}
                  >
                    <Text style={styles.contextRowTitle} numberOfLines={1}>
                      Region: {selectedRegion ? selectedRegion : 'All'}
                    </Text>
                    <Text style={styles.contextRowChevron}>
                      {expandedSection === 'region' ? '▴' : '▾'}
                    </Text>
                  </TouchableOpacity>
                  {expandedSection === 'region' && (
                    <ScrollView style={styles.subDropdownScroll} nestedScrollEnabled>
                      <TouchableOpacity
                        style={[
                          styles.subItem,
                          selectedRegion === null && styles.subItemActive,
                        ]}
                        onPress={() => handleSelectRegion(null)}
                      >
                        <Text
                          style={[
                            styles.subItemText,
                            selectedRegion === null && styles.subItemTextActive,
                          ]}
                        >
                          All Regions
                        </Text>
                      </TouchableOpacity>
                      {regions.map((region) => (
                        <TouchableOpacity
                          key={region}
                          style={[
                            styles.subItem,
                            selectedRegion === region && styles.subItemActive,
                          ]}
                          onPress={() => handleSelectRegion(region)}
                        >
                          <Text
                            style={[
                              styles.subItemText,
                              selectedRegion === region && styles.subItemTextActive,
                            ]}
                          >
                            {region}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  )}

                  {/* 4. Favorites Dropdown */}
                  <TouchableOpacity
                    style={styles.contextRow}
                    onPress={() => toggleMenuSection('favorites')}
                  >
                    <Text style={styles.contextRowTitle}>
                      Favorites ({favorites.length})
                    </Text>
                    <Text style={styles.contextRowChevron}>
                      {expandedSection === 'favorites' ? '▴' : '▾'}
                    </Text>
                  </TouchableOpacity>
                  {expandedSection === 'favorites' && (
                    <View style={styles.subDropdown}>
                      {favorites.length === 0 ? (
                        <Text style={styles.dropdownEmpty}>
                          No favorites yet. Tap ☆ on any recipe to save it.
                        </Text>
                      ) : (
                        <ScrollView style={styles.subDropdownScroll} nestedScrollEnabled>
                          {favorites.map((fav) => (
                            <View key={fav.id} style={styles.favoriteDropdownRow}>
                              <TouchableOpacity
                                style={{ flex: 1 }}
                                onPress={() => openRecipeDetail(fav)}
                              >
                                <Text style={styles.subItemText} numberOfLines={1}>
                                  {fav.title}
                                </Text>
                                <Text style={styles.favoriteSubText}>
                                  {fav.course ? `${fav.course} • ` : ''}{fav.region}
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                onPress={() => toggleFavorite(fav)}
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                              >
                                <Text style={styles.removeFavText}>✕</Text>
                              </TouchableOpacity>
                            </View>
                          ))}
                        </ScrollView>
                      )}
                    </View>
                  )}

                  {/* 5. 7-Day Meal Plan Quick View */}
                  <TouchableOpacity
                    style={styles.contextRow}
                    onPress={() => toggleMenuSection('calendar')}
                  >
                    <Text style={styles.contextRowTitle}>
                      7-Day Meal Plan ({totalPlannedMeals})
                    </Text>
                    <Text style={styles.contextRowChevron}>
                      {expandedSection === 'calendar' ? '▴' : '▾'}
                    </Text>
                  </TouchableOpacity>
                  {expandedSection === 'calendar' && (
                    <View style={styles.subDropdown}>
                      {totalPlannedMeals === 0 ? (
                        <Text style={styles.dropdownEmpty}>
                          No meals assigned yet. Tap any recipe and pick a day (Mon–Sun).
                        </Text>
                      ) : (
                        <ScrollView style={styles.subDropdownScroll} nestedScrollEnabled>
                          {DAYS_OF_WEEK.map((day) => {
                            const meals = weeklyPlan[day];
                            if (meals.length === 0) return null;
                            return (
                              <View key={day} style={styles.contextDayGroup}>
                                <Text style={styles.contextDayLabel}>{day}</Text>
                                {meals.map((meal) => (
                                  <View key={`${day}-${meal.id}`} style={styles.contextDayMealRow}>
                                    <TouchableOpacity
                                      style={{ flex: 1 }}
                                      onPress={() => openRecipeDetail(meal)}
                                    >
                                      <Text style={styles.subItemText} numberOfLines={1}>
                                        • {meal.title}
                                      </Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                      onPress={() => removeRecipeFromDay(day, meal.id)}
                                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                    >
                                      <Text style={styles.removeFavText}>✕</Text>
                                    </TouchableOpacity>
                                  </View>
                                ))}
                              </View>
                            );
                          })}
                        </ScrollView>
                      )}
                    </View>
                  )}

                  {/* 6. Add Recipe Manually (Saves to Supabase) */}
                  <TouchableOpacity
                    style={styles.contextRow}
                    onPress={() => {
                      closeMenu();
                      setActiveScreen('add');
                    }}
                  >
                    <Text style={styles.addRecipeMenuTitle}>+ Add Recipe to Database</Text>
                    <Text style={styles.contextRowChevron}>→</Text>
                  </TouchableOpacity>

                  {/* 7. Tip Jar Dropdown (Hidden when ENABLE_TIP_JAR is false) */}
                  {ENABLE_TIP_JAR && (
                    <>
                      <TouchableOpacity
                        style={styles.contextRow}
                        onPress={() => toggleMenuSection('donate')}
                      >
                        <Text style={styles.contextRowTitle}>☕ Tip Jar</Text>
                        <Text style={styles.contextRowChevron}>
                          {expandedSection === 'donate' ? '▴' : '▾'}
                        </Text>
                      </TouchableOpacity>
                      {expandedSection === 'donate' && (
                        <View style={styles.tipDropdownBox}>
                          <Text style={styles.tipBlurb}>
                            Enjoying Pantry Pal? Leave a tip to support new features and recipes:
                          </Text>
                          <View style={styles.tipButtonsRow}>
                            {TIP_TIERS.map((tier) => {
                              const displayPrice = tipPrices[tier.sku] || tier.fallbackPrice;
                              const isBusy = purchasingSku === tier.sku;
                              return (
                                <TouchableOpacity
                                  key={tier.sku}
                                  style={styles.tipTierBtn}
                                  disabled={purchasingSku !== null}
                                  onPress={() => handleSendTip(tier.sku)}
                                >
                                  {isBusy ? (
                                    <ActivityIndicator size="small" color="#1b4332" />
                                  ) : (
                                    <>
                                      <Text style={styles.tipTierLabel}>{tier.label}</Text>
                                      <Text style={styles.tipTierPrice}>{displayPrice}</Text>
                                    </>
                                  )}
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        </View>
                      )}
                    </>
                  )}

                  {/* 8. About & Credits Row */}
                  <TouchableOpacity
                    style={styles.contextRow}
                    onPress={() => {
                      closeMenu();
                      setCreditsModalVisible(true);
                    }}
                  >
                    <Text style={styles.contextRowTitle}>ℹ️ About & Credits</Text>
                    <Text style={styles.contextRowChevron}>→</Text>
                  </TouchableOpacity>

                  {/* 9. Random Main + Apply Row */}
                  <View style={styles.contextFooter}>
                    <TouchableOpacity
                      style={styles.randomMenuBtn}
                      onPress={handleRandomRecipe}
                      disabled={randomLoading}
                    >
                      {randomLoading ? (
                        <ActivityIndicator size="small" color="#fff" />
                      ) : (
                        <Text style={styles.randomMenuBtnText}>Random Main</Text>
                      )}
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.applyMenuBtn}
                      onPress={() => searchRecipes()}
                    >
                      <Text style={styles.applyMenuBtnText}>Apply & Search</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {/* Active Filters Summary Strip */}
              {activeFilterCount > 0 && !menuOpen && (
                <View style={styles.activeFiltersStrip}>
                  <Text style={styles.activeFiltersText} numberOfLines={1}>
                    Active: {[selectedCourse, selectedRegion, ...selectedTags].filter(Boolean).join(' • ')}
                  </Text>
                  <TouchableOpacity onPress={clearAllFilters}>
                    <Text style={styles.clearFiltersLink}>Clear</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Active Ingredient Search Banner */}
              {activeIngredientQuery && !menuOpen && (
                <View style={styles.ingredientSearchStrip}>
                  <Text style={styles.ingredientSearchStripText} numberOfLines={1}>
                    🔍 Ingredient: "{activeIngredientQuery}" (by most in Pantry)
                  </Text>
                  <TouchableOpacity onPress={() => searchRecipes()}>
                    <Text style={styles.clearFiltersLink}>Clear</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Find Recipes CTA */}
              <TouchableOpacity style={styles.searchButton} onPress={() => searchRecipes()}>
                <Text style={styles.searchButtonText}>Find Matching Recipes</Text>
              </TouchableOpacity>

              {/* Results List */}
              {loading ? (
                <ActivityIndicator size="large" color="#2e7d32" style={{ marginTop: 32 }} />
              ) : (
                <FlatList
                  style={{ flex: 1 }}
                  data={recipes}
                  keyExtractor={(item, index) => item.id || String(index)}
                  contentContainerStyle={{ paddingBottom: 92 }}
                  showsVerticalScrollIndicator={false}
                  ListHeaderComponent={
                    recipes.length > 0 ? (
                      <Text style={styles.resultsCountText}>
                        {activeIngredientQuery
                          ? `${recipes.length} ${recipes.length === 1 ? 'recipe' : 'recipes'} with "${activeIngredientQuery}" • sorted by My Pantry`
                          : `Showing ${recipes.length} matching ${recipes.length === 1 ? 'recipe' : 'recipes'}`}
                      </Text>
                    ) : null
                  }
                  ListEmptyComponent={
                    hasSearched ? (
                      <View style={styles.emptyStateBox}>
                        <Text style={styles.emptyText}>
                          {activeIngredientQuery
                            ? `No recipes found containing "${activeIngredientQuery}".`
                            : 'No matching recipes found.'}
                        </Text>
                        <TouchableOpacity
                          style={styles.emptyActionBtn}
                          onPress={() =>
                            activeIngredientQuery
                              ? setIngredientSearchModalVisible(true)
                              : setActiveScreen('pantry')
                          }
                        >
                          <Text style={styles.emptyActionText}>
                            {activeIngredientQuery ? 'Try Another Ingredient' : 'Update My Pantry'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <View style={styles.emptyStateBox}>
                        <Text style={styles.emptyText}>
                          Tap "Find Matching Recipes" to match your {pantry.length} pantry items, or tap 🔍 to search for recipes by a specific ingredient.
                        </Text>
                      </View>
                    )
                  }
                  renderItem={renderRecipeCard}
                />
              )}

              {/* Floating Spyglass Search Button */}
              {!menuOpen && (
                <TouchableOpacity
                  style={styles.floatingSearchFab}
                  activeOpacity={0.85}
                  onPress={() => {
                    setIngredientQuerySuggestions([]);
                    setIngredientSearchModalVisible(true);
                  }}
                  accessibilityLabel="Search recipes by ingredient"
                >
                  <Text style={styles.floatingSearchIcon}>🔍</Text>
                </TouchableOpacity>
              )}
            </>
          )}

          {activeScreen === 'pantry' && (
            /* ================= MY PANTRY SCREEN ================= */
            <>
              <View style={styles.topHeaderRow}>
                <View>
                  <Text style={styles.header}>My Pantry</Text>
                  <Text style={styles.staplesBanner}>
                    Always stocked: Salt, Pepper, Sugar, Flour, Water
                  </Text>
                </View>
                {pantry.length > 0 && (
                  <TouchableOpacity onPress={confirmClearPantry}>
                    <Text style={styles.clearText}>Clear All</Text>
                  </TouchableOpacity>
                )}
              </View>

              <ScrollView
                style={styles.editorScroll}
                contentContainerStyle={styles.editorContent}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                {/* Add Ingredient Card */}
                <View style={styles.panelCard}>
                  <Text style={styles.panelLabel}>Add to Pantry</Text>
                  <View style={styles.inputRow}>
                    <TextInput
                      style={styles.input}
                      placeholder="Type an ingredient (e.g., salmon)..."
                      placeholderTextColor="#888"
                      value={inputText}
                      onChangeText={setInputText}
                      onSubmitEditing={() => addIngredient(inputText)}
                      returnKeyType="done"
                      autoCorrect={false}
                    />
                    <TouchableOpacity
                      style={styles.addButton}
                      onPress={() => addIngredient(inputText)}
                    >
                      <Text style={styles.addButtonText}>Add</Text>
                    </TouchableOpacity>
                  </View>

                  {/* Optional Weight Inputs when typing a Meat or Seafood item */}
                  {showAddWeightInputs && (
                    <View style={styles.addWeightRow}>
                      <Text style={styles.weightPromptLabel}>Weight:</Text>
                      <TextInput
                        style={styles.weightInput}
                        placeholder="0"
                        placeholderTextColor="#888"
                        keyboardType="number-pad"
                        maxLength={3}
                        value={inputLbs}
                        onChangeText={(val) => setInputLbs(sanitizeWeight(val))}
                      />
                      <Text style={styles.weightUnit}>lb</Text>
                      <TextInput
                        style={styles.weightInput}
                        placeholder="0"
                        placeholderTextColor="#888"
                        keyboardType="number-pad"
                        maxLength={2}
                        value={inputOz}
                        onChangeText={(val) => setInputOz(sanitizeWeight(val))}
                      />
                      <Text style={styles.weightUnit}>oz</Text>
                    </View>
                  )}

                  {/* Autocomplete Suggestions */}
                  {suggestions.length > 0 && (
                    <View style={styles.suggestionsBox}>
                      {suggestions.map((item) => (
                        <TouchableOpacity
                          key={item}
                          style={styles.suggestionItem}
                          onPress={() => addIngredient(item)}
                        >
                          <Text style={styles.suggestionText}>+ {item}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}

                  {/* Quick-Add Suggestions */}
                  <Text style={styles.subLabel}>Quick Add</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.quickAddRow}
                  >
                    {QUICK_ADD_ITEMS.filter((item) => !pantryNames.includes(item)).map((item) => (
                      <TouchableOpacity
                        key={item}
                        style={styles.quickChip}
                        onPress={() => addIngredient(item, '', '')}
                      >
                        <Text style={styles.quickChipText}>+ {item}</Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </View>

                {/* On-Hand Pantry Inventory List */}
                <View style={styles.panelCard}>
                  <Text style={styles.panelLabel}>
                    On Hand ({pantry.length})
                  </Text>

                  {pantry.length === 0 ? (
                    <Text style={styles.emptyPantryHint}>
                      Your pantry is empty. Add ingredients above to start matching recipes.
                    </Text>
                  ) : (
                    pantry.map((item) => {
                      const trackWeight = isMeatOrSeafood(item.name);
                      return (
                        <View key={item.name} style={styles.pantryListRow}>
                          <View style={{ flex: 1, marginRight: 8 }}>
                            <Text style={styles.pantryListText}>{item.name}</Text>
                            {trackWeight && (
                              <View style={styles.inlineWeightRow}>
                                <TextInput
                                  style={styles.weightInputSmall}
                                  placeholder="0"
                                  placeholderTextColor="#999"
                                  keyboardType="number-pad"
                                  maxLength={3}
                                  value={item.lbs ?? ''}
                                  onChangeText={(val) => updateWeight(item.name, 'lbs', val)}
                                />
                                <Text style={styles.weightUnit}>lb</Text>
                                <TextInput
                                  style={styles.weightInputSmall}
                                  placeholder="0"
                                  placeholderTextColor="#999"
                                  keyboardType="number-pad"
                                  maxLength={2}
                                  value={item.oz ?? ''}
                                  onChangeText={(val) => updateWeight(item.name, 'oz', val)}
                                />
                                <Text style={styles.weightUnit}>oz</Text>
                              </View>
                            )}
                          </View>
                          <TouchableOpacity
                            style={styles.removeItemBtn}
                            onPress={() => removeIngredient(item.name)}
                          >
                            <Text style={styles.removeItemText}>Remove</Text>
                          </TouchableOpacity>
                        </View>
                      );
                    })
                  )}
                </View>

                {/* Blocked Recipes Management */}
                {blockedRecipes.length > 0 && (
                  <View style={styles.panelCard}>
                    <View style={styles.panelHeaderRow}>
                      <Text style={styles.panelLabel}>
                        Blocked Recipes ({blockedRecipes.length})
                      </Text>
                      <TouchableOpacity onPress={() => setBlockedRecipes([])}>
                        <Text style={styles.clearText}>Unblock All</Text>
                      </TouchableOpacity>
                    </View>
                    {blockedRecipes.map((b) => (
                      <View key={b.id} style={styles.blockedRow}>
                        <Text style={styles.blockedTitle} numberOfLines={1}>
                          {b.title}
                        </Text>
                        <TouchableOpacity onPress={() => unblockRecipe(b.id)}>
                          <Text style={styles.unblockText}>Unblock</Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                )}
              </ScrollView>

              {/* Pinned Return to Recipe Search Button */}
              <TouchableOpacity
                style={styles.returnSearchBtn}
                onPress={() => {
                  Keyboard.dismiss();
                  setActiveScreen('recipes');
                  searchRecipes();
                }}
              >
                <Text style={styles.returnSearchBtnText}>
                  Done — Return to Recipe Search
                </Text>
              </TouchableOpacity>
            </>
          )}

          {activeScreen === 'calendar' && (
            /* ================= 7-DAY MEAL CALENDAR SCREEN ================= */
            <>
              <View style={styles.topHeaderRow}>
                <View>
                  <Text style={styles.header}>7-Day Plan</Text>
                  <Text style={styles.staplesBanner}>
                    Tap any recipe in search to assign it to a day
                  </Text>
                </View>
                {totalPlannedMeals > 0 && (
                  <TouchableOpacity onPress={confirmClearWeek}>
                    <Text style={styles.clearText}>Clear Week</Text>
                  </TouchableOpacity>
                )}
              </View>

              <ScrollView
                style={styles.editorScroll}
                contentContainerStyle={styles.editorContent}
                showsVerticalScrollIndicator={false}
              >
                {DAYS_OF_WEEK.map((day) => {
                  const dayRecipes = weeklyPlan[day];
                  return (
                    <View key={day} style={styles.panelCard}>
                      <View style={styles.panelHeaderRow}>
                        <Text style={styles.dayHeaderTitle}>{day}</Text>
                        <TouchableOpacity
                          style={styles.addDayMealBtn}
                          onPress={() => setActiveScreen('recipes')}
                        >
                          <Text style={styles.addDayMealBtnText}>+ Browse</Text>
                        </TouchableOpacity>
                      </View>

                      {dayRecipes.length === 0 ? (
                        <Text style={styles.emptyPantryHint}>No recipes assigned</Text>
                      ) : (
                        dayRecipes.map((recipe) => (
                          <View key={`${day}-${recipe.id}`} style={styles.calendarMealRow}>
                            <TouchableOpacity
                              style={{ flex: 1, marginRight: 8 }}
                              onPress={() => openRecipeDetail(recipe)}
                            >
                              <Text style={styles.calendarMealTitle} numberOfLines={1}>
                                {recipe.title}
                              </Text>
                              <Text style={styles.favoriteSubText}>
                                {recipe.course ? `${recipe.course} • ` : ''}
                                {recipe.region} • {(recipe.tags || []).join(', ')}
                              </Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={styles.removeItemBtn}
                              onPress={() => removeRecipeFromDay(day, recipe.id)}
                            >
                              <Text style={styles.removeItemText}>Remove</Text>
                            </TouchableOpacity>
                          </View>
                        ))
                      )}
                    </View>
                  );
                })}
              </ScrollView>
            </>
          )}

          {activeScreen === 'add' && (
            /* ================= ADD RECIPE TO SUPABASE SCREEN ================= */
            <>
              <View style={styles.topHeaderRow}>
                <View>
                  <Text style={styles.header}>Add Recipe</Text>
                  <Text style={styles.staplesBanner}>
                    Validated & saved to the Supabase database
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.pantryPillBtn}
                  onPress={() => setActiveScreen('recipes')}
                >
                  <Text style={styles.pantryPillText}>Cancel</Text>
                </TouchableOpacity>
              </View>

              <ScrollView
                ref={addScrollRef}
                style={styles.editorScroll}
                contentContainerStyle={styles.editorContent}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                showsVerticalScrollIndicator={false}
              >
                <View style={styles.panelCard}>
                  <View style={styles.requirementsBox}>
                    <Text style={styles.requirementsTitle}>Database Requirements:</Text>
                    <Text style={styles.requirementsItem}>
                      • Every ingredient must include a quantity (e.g., "1 lb chicken", "2 tbsp oil")
                    </Text>
                    <Text style={styles.requirementsItem}>
                      • Steps must include temperature/heat (e.g., "375°F", "medium heat") and time (e.g., "20 minutes")
                    </Text>
                  </View>

                  <Text style={styles.panelLabel}>Recipe Title</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g., Garlic Butter Salmon"
                    placeholderTextColor="#888"
                    value={newTitle}
                    onChangeText={setNewTitle}
                  />

                  <Text style={[styles.panelLabel, { marginTop: 12 }]}>Course / Dish Type</Text>
                  <View style={styles.tagChipsWrap}>
                    {COURSE_OPTIONS.map((course) => {
                      const active = newCourse === course;
                      return (
                        <TouchableOpacity
                          key={course}
                          style={[styles.tagChip, active && styles.tagChipActive]}
                          onPress={() => setNewCourse(course)}
                        >
                          <Text style={[styles.tagChipText, active && styles.tagChipTextActive]}>
                            {course}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  <Text style={[styles.panelLabel, { marginTop: 12 }]}>Region / Cuisine</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g., Italian, Mexican, Homemade"
                    placeholderTextColor="#888"
                    value={newRegion}
                    onChangeText={setNewRegion}
                  />

                  <Text style={[styles.panelLabel, { marginTop: 12 }]}>Taste & Category</Text>
                  <View style={styles.tagChipsWrap}>
                    {TASTE_OPTIONS.map((tag) => {
                      const active = newTags.includes(tag);
                      return (
                        <TouchableOpacity
                          key={tag}
                          style={[styles.tagChip, active && styles.tagChipActive]}
                          onPress={() => toggleNewRecipeTag(tag)}
                        >
                          <Text style={[styles.tagChipText, active && styles.tagChipTextActive]}>
                            {tag}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  <Text style={[styles.panelLabel, { marginTop: 12 }]}>
                    Ingredients (one per line, with quantities)
                  </Text>
                  <TextInput
                    style={[styles.input, styles.multilineInput]}
                    placeholder={'1 lb salmon\n2 cloves garlic\n1 tbsp butter'}
                    placeholderTextColor="#888"
                    multiline
                    textAlignVertical="top"
                    value={newIngredientsText}
                    onChangeText={setNewIngredientsText}
                    onFocus={() =>
                      setTimeout(() => addScrollRef.current?.scrollTo({ y: 220, animated: true }), 150)
                    }
                  />

                  <Text style={[styles.panelLabel, { marginTop: 12 }]}>
                    Instructions (one step per line, with temp & time)
                  </Text>
                  <TextInput
                    style={[styles.input, styles.multilineInput]}
                    placeholder={
                      'Preheat skillet over medium heat.\nSear salmon in butter for 4 minutes per side until 145°F internal temp.'
                    }
                    placeholderTextColor="#888"
                    multiline
                    textAlignVertical="top"
                    value={newInstructionsText}
                    onChangeText={setNewInstructionsText}
                    onFocus={() =>
                      setTimeout(() => addScrollRef.current?.scrollToEnd({ animated: true }), 150)
                    }
                  />

                  <TouchableOpacity
                    style={[styles.saveRecipeBtn, submittingRecipe && { opacity: 0.7 }]}
                    onPress={handleSaveRecipeToSupabase}
                    disabled={submittingRecipe}
                  >
                    {submittingRecipe ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <Text style={styles.saveRecipeBtnText}>Validate & Save to Supabase</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </ScrollView>
            </>
          )}
        </View>

        {/* Bottom Navigation Bar */}
        <View style={styles.tabBar}>
          <TouchableOpacity
            style={styles.tabButton}
            onPress={() => {
              closeMenu();
              setActiveScreen('recipes');
            }}
          >
            <Text style={[styles.tabText, activeScreen === 'recipes' && styles.tabTextActive]}>
              Recipes
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.tabButton}
            onPress={() => {
              closeMenu();
              setActiveScreen('pantry');
            }}
          >
            <Text style={[styles.tabText, activeScreen === 'pantry' && styles.tabTextActive]}>
              My Pantry ({pantry.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.tabButton}
            onPress={() => {
              closeMenu();
              setActiveScreen('calendar');
            }}
          >
            <Text style={[styles.tabText, activeScreen === 'calendar' && styles.tabTextActive]}>
              Calendar ({totalPlannedMeals})
            </Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      {/* Ingredient Search Modal (Triggered by Floating Spyglass Button) */}
      <Modal
        visible={ingredientSearchModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIngredientSearchModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.searchModalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={styles.searchModalCard}>
            <View style={styles.panelHeaderRow}>
              <Text style={styles.searchModalTitle}>🔍 Search by Ingredient</Text>
              <TouchableOpacity
                onPress={() => setIngredientSearchModalVisible(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={styles.removeFavText}>✕</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.searchModalSub}>
              Returns recipes containing your requested ingredient, sorted by ones with the most items already in My Pantry.
            </Text>

            <View style={styles.inputRow}>
              <TextInput
                style={styles.input}
                placeholder="e.g., salmon, avocado, rice..."
                placeholderTextColor="#888"
                value={ingredientQueryInput}
                onChangeText={setIngredientQueryInput}
                onSubmitEditing={() => searchRecipesByIngredient()}
                returnKeyType="search"
                autoFocus
                autoCorrect={false}
              />
              {ingredientQueryInput.length > 0 && (
                <TouchableOpacity
                  style={styles.clearInputBtn}
                  onPress={() => {
                    setIngredientQueryInput('');
                    setIngredientQuerySuggestions([]);
                  }}
                >
                  <Text style={styles.clearInputBtnText}>✕</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={styles.searchModalGoBtn}
                onPress={() => searchRecipesByIngredient()}
              >
                <Text style={styles.searchModalGoBtnText}>Search</Text>
              </TouchableOpacity>
            </View>

            {/* Autocomplete Ingredient Matches */}
            {ingredientQuerySuggestions.length > 0 && (
              <View style={styles.suggestionsBox}>
                {ingredientQuerySuggestions.slice(0, 5).map((item) => (
                  <TouchableOpacity
                    key={item}
                    style={styles.suggestionItem}
                    onPress={() => searchRecipesByIngredient(item)}
                  >
                    <Text style={styles.suggestionText}>🔍 {item}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {/* Quick-Pick Chips from My Pantry */}
            {pantryNames.length > 0 && (
              <>
                <Text style={styles.subLabel}>Quick Search from My Pantry</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.quickAddRow}
                >
                  {pantryNames.map((item) => (
                    <TouchableOpacity
                      key={item}
                      style={styles.quickChip}
                      onPress={() => searchRecipesByIngredient(item)}
                    >
                      <Text style={styles.quickChipText}>{item}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* About & Credits Modal */}
      <Modal
        visible={creditsModalVisible}
        animationType="slide"
        onRequestClose={() => setCreditsModalVisible(false)}
      >
        <View style={styles.modalContainer}>
          <View style={styles.modalTopBar}>
            <TouchableOpacity
              onPress={() => setCreditsModalVisible(false)}
              style={styles.closeButton}
            >
              <Text style={styles.closeButtonText}>← Back</Text>
            </TouchableOpacity>
            <Text style={styles.creditsHeaderTitle}>About & Credits</Text>
            <View style={{ width: 60 }} />
          </View>

          <ScrollView contentContainerStyle={styles.modalScroll}>
            <Text style={styles.modalTitle}>Pantry Pal</Text>
            <Text style={styles.creditsSubtitle}>
              Smart ingredient matching and 7-day meal planning for your kitchen.
            </Text>

            <View style={styles.creditsCard}>
              <Text style={styles.creditsSectionTitle}>Recipe Sources</Text>
              <Text style={styles.creditsBody}>
                • USDA MyPlate Kitchen (Public Domain){'\n'}
                • based.cooking (Public Domain / CC0){'\n'}
                • Community-submitted recipes
              </Text>
            </View>

            <View style={styles.creditsCard}>
              <Text style={styles.creditsSectionTitle}>Built With</Text>
              <Text style={styles.creditsBody}>
                • Expo & React Native{'\n'}
                • Supabase (PostgreSQL Recipe Database)
                {ENABLE_TIP_JAR ? '\n• Google Play Billing' : ''}
              </Text>
            </View>

            <View style={styles.creditsCard}>
              <Text style={styles.creditsSectionTitle}>Food Safety & Allergen Disclaimer</Text>
              <Text style={styles.creditsBody}>
                Recipes and ingredient matches are provided for informational purposes only. Always verify ingredient labels for potential allergens, check meat and seafood for freshness, and cook all proteins to USDA-recommended safe internal temperatures.
              </Text>
            </View>

            <TouchableOpacity
              style={styles.privacyLinkBtn}
              onPress={() =>
                Linking.openURL('https://barterdm.github.io/recipe-pantry-app/privacy.html')
              }
            >
              <Text style={styles.privacyLinkBtnText}>View Privacy Policy</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </Modal>

      {/* Recipe Detail Modal */}
      <Modal
        visible={modalVisible}
        animationType="slide"
        onRequestClose={closeRecipeDetail}
      >
        <View style={styles.modalContainer}>
          <View style={styles.modalTopBar}>
            <TouchableOpacity onPress={closeRecipeDetail} style={styles.closeButton}>
              <Text style={styles.closeButtonText}>← Back</Text>
            </TouchableOpacity>
            {selectedMatch && (
              <View style={styles.modalTopRight}>
                {!!(recipeDetail?.course || selectedMatch.course) && (
                  <Text style={styles.courseBadge}>
                    {recipeDetail?.course || selectedMatch.course}
                  </Text>
                )}
                <Text style={styles.regionBadge}>{selectedMatch.region}</Text>
                <TouchableOpacity
                  style={styles.iconBtn}
                  onPress={() => toggleFavorite(selectedMatch)}
                >
                  <Text
                    style={[
                      styles.bookmarkIcon,
                      isFavorite(selectedMatch.id) && styles.bookmarkIconActive,
                    ]}
                  >
                    {isFavorite(selectedMatch.id) ? '★' : '☆'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.iconBtn}
                  onPress={() => confirmBlockRecipe(selectedMatch)}
                >
                  <Text style={styles.blockIcon}>⊘</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {detailLoading ? (
            <ActivityIndicator size="large" color="#2e7d32" style={{ marginTop: 40 }} />
          ) : !recipeDetail ? (
            <View style={styles.emptyStateBox}>
              <Text style={styles.emptyText}>
                Could not load recipe details. Tap Back and try again.
              </Text>
            </View>
          ) : (
            <ScrollView contentContainerStyle={styles.modalScroll}>
              {recipeDetail.image_url && (
                <Image
                  source={{ uri: recipeDetail.image_url }}
                  style={styles.heroImage}
                />
              )}

              <Text style={styles.modalTitle}>{recipeDetail.title}</Text>
              <Text style={styles.modalTags}>{(recipeDetail.tags || []).join(' • ')}</Text>

              {/* Assign / Remove from 7-Day Meal Plan */}
              {selectedMatch && (
                <View style={styles.dayAssignBox}>
                  <Text style={styles.dayAssignLabel}>Assign to 7-Day Calendar:</Text>
                  <View style={styles.dayPillsRow}>
                    {DAYS_OF_WEEK.map((day) => {
                      const assigned = weeklyPlan[day].some((r) => r.id === selectedMatch.id);
                      return (
                        <TouchableOpacity
                          key={day}
                          style={[styles.dayPill, assigned && styles.dayPillActive]}
                          onPress={() => toggleRecipeOnDay(day, selectedMatch)}
                        >
                          <Text style={[styles.dayPillText, assigned && styles.dayPillTextActive]}>
                            {day.slice(0, 3)}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              )}

              {/* Make Button (Deducts Meat & Seafood from My Pantry) */}
              <View style={styles.makeSection}>
                <TouchableOpacity
                  style={[
                    styles.makeBtn,
                    !makeAnalysis.canMake && styles.makeBtnDisabled,
                  ]}
                  disabled={!makeAnalysis.canMake}
                  onPress={handleMakeRecipe}
                >
                  <Text
                    style={[
                      styles.makeBtnText,
                      !makeAnalysis.canMake && styles.makeBtnTextDisabled,
                    ]}
                  >
                    Make
                  </Text>
                </TouchableOpacity>
                {!makeAnalysis.canMake && !!makeAnalysis.shortageReason && (
                  <Text style={styles.makeShortageText}>
                    {makeAnalysis.shortageReason}
                  </Text>
                )}
              </View>

              <Text style={styles.sectionTitle}>Ingredients</Text>
              <View style={styles.ingredientList}>
                {(recipeDetail.display_ingredients || []).map((ing, index) => {
                  const missing = isIngredientMissing(ing);
                  return (
                    <View
                      key={`${ing}-${index}`}
                      style={[
                        styles.ingredientRow,
                        missing ? styles.ingredientMissingBg : styles.ingredientOwnedBg,
                      ]}
                    >
                      <Text style={missing ? styles.missingIcon : styles.ownedIcon}>
                        {missing ? '✕' : '✓'}
                      </Text>
                      <Text
                        style={[
                          styles.ingredientText,
                          missing ? styles.ingredientMissingText : styles.ingredientOwnedText,
                        ]}
                      >
                        {ing}
                      </Text>
                    </View>
                  );
                })}
              </View>

              <Text style={styles.sectionTitle}>Instructions</Text>
              {(recipeDetail.instructions || []).map((step, index) => (
                <View key={index} style={styles.stepRow}>
                  <Text style={styles.stepNumber}>{index + 1}.</Text>
                  <Text style={styles.stepText}>{step}</Text>
                </View>
              ))}
            </ScrollView>
          )}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fullSplashContainer: {
    flex: 1,
    backgroundColor: '#4e3624',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullSplashImage: {
    width: '100%',
    height: '100%',
  },
  container: {
    flex: 1,
    backgroundColor: '#f4f6f8',
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 24) + 8 : 8,
  },
  content: { flex: 1, paddingHorizontal: 16 },
  topHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  hamburgerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#d0d5dd',
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  hamburgerBtnActive: {
    backgroundColor: '#e8f5e9',
    borderColor: '#2e7d32',
  },
  hamburgerIcon: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1a1a1a',
  },
  hamburgerIconActive: {
    color: '#1b4332',
  },
  filterBadge: {
    backgroundColor: '#2e7d32',
    borderRadius: 10,
    minWidth: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6,
    paddingHorizontal: 4,
  },
  filterBadgeText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '700',
  },
  header: { fontSize: 26, fontWeight: '700', color: '#1a1a1a' },
  staplesBanner: { fontSize: 12, color: '#666', marginTop: 2 },
  pantryPillBtn: {
    backgroundColor: '#e8f5e9',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
  },
  pantryPillText: { color: '#1b4332', fontWeight: '700', fontSize: 13 },

  // Triple-Line Context Menu
  contextMenu: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#d0d5dd',
    borderRadius: 12,
    marginBottom: 12,
    overflow: 'hidden',
  },
  contextRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f3f5',
  },
  contextRowTitle: { fontSize: 15, fontWeight: '600', color: '#1a1a1a', flex: 1 },
  addRecipeMenuTitle: { fontSize: 15, fontWeight: '700', color: '#2e7d32', flex: 1 },
  contextRowChevron: { fontSize: 14, color: '#555', marginLeft: 8 },
  subDropdown: {
    backgroundColor: '#f8f9fa',
    borderBottomWidth: 1,
    borderBottomColor: '#e6e8eb',
  },
  subDropdownScroll: {
    maxHeight: 190,
    backgroundColor: '#f8f9fa',
    borderBottomWidth: 1,
    borderBottomColor: '#e6e8eb',
  },
  subItem: {
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#eef0f2',
  },
  subItemActive: { backgroundColor: '#e8f5e9' },
  subItemText: { fontSize: 14, color: '#333' },
  subItemTextActive: { color: '#1b4332', fontWeight: '700' },
  dropdownEmpty: {
    padding: 14,
    textAlign: 'center',
    color: '#666',
    fontSize: 13,
  },
  favoriteDropdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#eef0f2',
  },
  favoriteSubText: { fontSize: 12, color: '#666', marginTop: 2 },
  removeFavText: { fontSize: 15, color: '#999', paddingLeft: 12 },
  contextDayGroup: {
    paddingVertical: 8,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#eef0f2',
  },
  contextDayLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#2e7d32',
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  contextDayMealRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
  },
  tipDropdownBox: {
    backgroundColor: '#f8f9fa',
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#e6e8eb',
  },
  tipBlurb: {
    fontSize: 13,
    color: '#444',
    marginBottom: 10,
    lineHeight: 18,
  },
  tipButtonsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  tipTierBtn: {
    flex: 1,
    backgroundColor: '#e8f5e9',
    borderWidth: 1,
    borderColor: '#2e7d32',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 54,
  },
  tipTierLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1b4332',
    marginBottom: 2,
  },
  tipTierPrice: {
    fontSize: 13,
    fontWeight: '700',
    color: '#2e7d32',
  },
  contextFooter: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    backgroundColor: '#fff',
  },
  randomMenuBtn: {
    flex: 1,
    backgroundColor: '#1a1a1a',
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: 'center',
  },
  randomMenuBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  applyMenuBtn: {
    flex: 1,
    backgroundColor: '#2e7d32',
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: 'center',
  },
  applyMenuBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },

  // Active Filters & Ingredient Search Strips
  activeFiltersStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#e8f5e9',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    marginBottom: 10,
  },
  activeFiltersText: { fontSize: 13, color: '#1b4332', fontWeight: '600', flex: 1, marginRight: 8 },
  ingredientSearchStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#e3f2fd',
    borderWidth: 1,
    borderColor: '#90caf9',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    marginBottom: 10,
  },
  ingredientSearchStripText: {
    fontSize: 13,
    color: '#0d47a1',
    fontWeight: '700',
    flex: 1,
    marginRight: 8,
  },
  clearFiltersLink: { fontSize: 13, color: '#b02a37', fontWeight: '700' },

  searchButton: {
    backgroundColor: '#2e7d32',
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 12,
  },
  searchButtonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  resultsCountText: { fontSize: 12, fontWeight: '600', color: '#555', marginBottom: 8 },

  // Floating Spyglass Search Button
  floatingSearchFab: {
    position: 'absolute',
    right: 16,
    bottom: 18,
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#2e7d32',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
  floatingSearchIcon: {
    fontSize: 24,
  },

  // Ingredient Search Modal
  searchModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  searchModalCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 18,
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
  },
  searchModalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#1a1a1a',
  },
  searchModalSub: {
    fontSize: 13,
    color: '#555',
    marginBottom: 12,
    lineHeight: 18,
  },
  clearInputBtn: {
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  clearInputBtnText: {
    fontSize: 15,
    color: '#888',
    fontWeight: '700',
  },
  searchModalGoBtn: {
    backgroundColor: '#2e7d32',
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 8,
    marginLeft: 6,
  },
  searchModalGoBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 14,
  },

  // Pantry, Calendar & Add Recipe Cards
  editorScroll: { flex: 1 },
  editorContent: { paddingBottom: 140 },
  panelCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#e6e8eb',
  },
  panelHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  panelLabel: { fontSize: 15, fontWeight: '700', color: '#1a1a1a', marginBottom: 8 },
  subLabel: { fontSize: 12, fontWeight: '600', color: '#666', marginTop: 10, marginBottom: 6 },
  clearText: { fontSize: 13, color: '#b02a37', fontWeight: '600' },
  emptyPantryHint: { fontSize: 13, color: '#888', fontStyle: 'italic' },

  // Validation Requirements Box
  requirementsBox: {
    backgroundColor: '#edf7ed',
    borderRadius: 8,
    padding: 10,
    marginBottom: 12,
  },
  requirementsTitle: { fontSize: 13, fontWeight: '700', color: '#1b4332', marginBottom: 4 },
  requirementsItem: { fontSize: 12, color: '#1b4332', lineHeight: 18 },

  inputRow: { flexDirection: 'row' },
  input: {
    flex: 1,
    backgroundColor: '#f8f9fa',
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    paddingHorizontal: 12,
    height: 44,
    color: '#1a1a1a',
  },
  multilineInput: {
    height: 100,
    paddingTop: 10,
    paddingBottom: 10,
  },
  addButton: {
    backgroundColor: '#1a1a1a',
    justifyContent: 'center',
    paddingHorizontal: 18,
    borderRadius: 8,
    marginLeft: 8,
  },
  addButtonText: { color: '#fff', fontWeight: '600' },

  // Add Recipe Tag Chips & Save CTA
  tagChipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tagChip: {
    borderWidth: 1,
    borderColor: '#d0d5dd',
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
  },
  tagChipActive: { backgroundColor: '#2e7d32', borderColor: '#2e7d32' },
  tagChipText: { fontSize: 13, color: '#333', fontWeight: '500' },
  tagChipTextActive: { color: '#fff', fontWeight: '700' },
  saveRecipeBtn: {
    backgroundColor: '#2e7d32',
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 16,
  },
  saveRecipeBtnText: { color: '#fff', fontSize: 16, fontWeight: '700' },

  // 7-Day Calendar Styles
  dayHeaderTitle: { fontSize: 16, fontWeight: '700', color: '#1a1a1a' },
  addDayMealBtn: {
    backgroundColor: '#e8f5e9',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  addDayMealBtnText: { fontSize: 12, fontWeight: '700', color: '#1b4332' },
  calendarMealRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 9,
    borderTopWidth: 1,
    borderTopColor: '#f1f3f5',
  },
  calendarMealTitle: { fontSize: 15, fontWeight: '600', color: '#1a1a1a' },

  // Weight Inputs for Meat & Seafood
  addWeightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 10,
    gap: 6,
  },
  weightPromptLabel: { fontSize: 13, fontWeight: '600', color: '#444', marginRight: 4 },
  weightInput: {
    width: 62,
    height: 40,
    backgroundColor: '#f8f9fa',
    borderWidth: 1,
    borderColor: '#d0d5dd',
    borderRadius: 8,
    textAlign: 'center',
    textAlignVertical: 'center',
    paddingVertical: 0,
    paddingHorizontal: 6,
    color: '#1a1a1a',
    fontSize: 15,
  },
  inlineWeightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
    gap: 6,
  },
  weightInputSmall: {
    width: 58,
    height: 38,
    backgroundColor: '#f8f9fa',
    borderWidth: 1,
    borderColor: '#d0d5dd',
    borderRadius: 8,
    textAlign: 'center',
    textAlignVertical: 'center',
    paddingVertical: 0,
    paddingHorizontal: 6,
    color: '#1a1a1a',
    fontSize: 15,
  },
  weightUnit: { fontSize: 14, color: '#555', fontWeight: '600', marginRight: 4 },

  suggestionsBox: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    marginTop: 6,
    overflow: 'hidden',
  },
  suggestionItem: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  suggestionText: { fontSize: 14, color: '#1a1a1a' },

  quickAddRow: { flexGrow: 0 },
  quickChip: {
    backgroundColor: '#f1f3f5',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    marginRight: 8,
  },
  quickChipText: { fontSize: 13, color: '#333' },

  // Dedicated Pantry Inventory Rows
  pantryListRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#f1f3f5',
  },
  pantryListText: {
    fontSize: 15,
    color: '#1a1a1a',
    fontWeight: '600',
    textTransform: 'capitalize',
  },
  removeItemBtn: {
    backgroundColor: '#fdecea',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  removeItemText: { fontSize: 12, fontWeight: '700', color: '#b02a37' },

  // Blocked Recipes Management
  blockedRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#f1f3f5',
  },
  blockedTitle: { fontSize: 14, color: '#555', flex: 1, marginRight: 10 },
  unblockText: { fontSize: 13, fontWeight: '700', color: '#2e7d32' },

  // Pinned Return Button
  returnSearchBtn: {
    backgroundColor: '#2e7d32',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 12,
  },
  returnSearchBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },

  // Recipe Cards
  emptyStateBox: { alignItems: 'center', marginTop: 40, paddingHorizontal: 20 },
  emptyText: { textAlign: 'center', color: '#666', fontSize: 15 },
  emptyActionBtn: {
    marginTop: 14,
    backgroundColor: '#e8f5e9',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
  },
  emptyActionText: { color: '#2e7d32', fontWeight: '700' },

  card: {
    backgroundColor: '#fff',
    padding: 15,
    borderRadius: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#e6e8eb',
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { fontSize: 16, fontWeight: '700', color: '#1a1a1a', flex: 1, marginRight: 8 },
  cardActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBtn: { padding: 2 },
  bookmarkIcon: { fontSize: 22, color: '#999' },
  bookmarkIconActive: { color: '#e6a800' },
  blockIcon: { fontSize: 20, color: '#b02a37' },
  metaRow: { flexDirection: 'row', alignItems: 'center', marginTop: 6, marginBottom: 8 },
  courseBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1b4332',
    backgroundColor: '#e8f5e9',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    marginRight: 6,
  },
  regionBadge: {
    fontSize: 12,
    color: '#555',
    backgroundColor: '#f1f3f5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginRight: 8,
  },
  plannedBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1b4332',
    backgroundColor: '#d8f3dc',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    marginRight: 8,
  },
  tagsText: { fontSize: 12, color: '#2e7d32', flex: 1 },
  cardBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  matchedCountPill: {
    backgroundColor: '#e3f2fd',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  matchedCountText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0d47a1',
  },
  readyPill: {
    alignSelf: 'flex-start',
    backgroundColor: '#e8f5e9',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  readyBadge: { fontSize: 13, fontWeight: '700', color: '#1b4332' },
  missingText: { fontSize: 13, color: '#b02a37' },

  // Bottom Navigation Bar
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#e0e0e0',
    paddingVertical: 12,
  },
  tabButton: { flex: 1, alignItems: 'center' },
  tabText: { fontSize: 15, fontWeight: '600', color: '#777' },
  tabTextActive: { color: '#2e7d32', fontWeight: '700' },

  // Modal styles
  modalContainer: {
    flex: 1,
    backgroundColor: '#fff',
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 0,
  },
  modalTopBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
  },
  modalTopRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  closeButton: { paddingVertical: 4, paddingRight: 12 },
  closeButtonText: { fontSize: 16, fontWeight: '600', color: '#2e7d32' },
  modalScroll: { padding: 16, paddingBottom: 48 },
  heroImage: {
    width: '100%',
    height: 220,
    borderRadius: 12,
    marginBottom: 16,
    backgroundColor: '#eee',
  },
  modalTitle: { fontSize: 24, fontWeight: '700', color: '#1a1a1a' },
  modalTags: { fontSize: 13, color: '#2e7d32', marginTop: 4, marginBottom: 14 },

  // About & Credits Modal Styles
  creditsHeaderTitle: { fontSize: 17, fontWeight: '700', color: '#1a1a1a' },
  creditsSubtitle: { fontSize: 14, color: '#555', marginTop: 4, marginBottom: 16 },
  creditsCard: {
    backgroundColor: '#f8f9fa',
    borderWidth: 1,
    borderColor: '#e6e8eb',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
  },
  creditsSectionTitle: { fontSize: 15, fontWeight: '700', color: '#1b4332', marginBottom: 6 },
  creditsBody: { fontSize: 14, color: '#333', lineHeight: 21 },
  privacyLinkBtn: {
    backgroundColor: '#e8f5e9',
    borderWidth: 1,
    borderColor: '#2e7d32',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 6,
  },
  privacyLinkBtnText: { color: '#1b4332', fontSize: 15, fontWeight: '700' },

  // 7-Day Assignment Pills inside Recipe Modal
  dayAssignBox: {
    backgroundColor: '#f8f9fa',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#e6e8eb',
  },
  dayAssignLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1a1a1a',
    marginBottom: 8,
  },
  dayPillsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 4,
  },
  dayPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#d0d5dd',
    backgroundColor: '#fff',
    alignItems: 'center',
  },
  dayPillActive: {
    backgroundColor: '#2e7d32',
    borderColor: '#2e7d32',
  },
  dayPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#333',
  },
  dayPillTextActive: {
    color: '#fff',
    fontWeight: '700',
  },

  // Make Button Section
  makeSection: { marginBottom: 16 },
  makeBtn: {
    backgroundColor: '#2e7d32',
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
  },
  makeBtnDisabled: {
    backgroundColor: '#d0d5dd',
  },
  makeBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  makeBtnTextDisabled: {
    color: '#777',
  },
  makeShortageText: {
    fontSize: 12,
    color: '#b02a37',
    marginTop: 6,
    textAlign: 'center',
  },

  sectionTitle: { fontSize: 18, fontWeight: '700', color: '#1a1a1a', marginBottom: 10, marginTop: 8 },
  ingredientList: { marginBottom: 16 },
  ingredientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginBottom: 6,
  },
  ingredientOwnedBg: { backgroundColor: '#edf7ed' },
  ingredientMissingBg: { backgroundColor: '#fdecea' },
  ownedIcon: { color: '#1b4332', fontWeight: '700', marginRight: 10, fontSize: 15 },
  missingIcon: { color: '#b02a37', fontWeight: '700', marginRight: 10, fontSize: 15 },
  ingredientText: { fontSize: 15, flex: 1 },
  ingredientOwnedText: { color: '#1b4332' },
  ingredientMissingText: { color: '#b02a37', fontWeight: '500' },
  stepRow: { flexDirection: 'row', marginBottom: 12 },
  stepNumber: { fontSize: 15, fontWeight: '700', color: '#2e7d32', width: 26 },
  stepText: { fontSize: 15, color: '#333', flex: 1, lineHeight: 22 },
});