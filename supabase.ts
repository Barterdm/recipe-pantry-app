import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://rcdjkkipsakvlhadqsmw.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_M16fBz1Ah5BzFh82qaTMDA_IYfrhswC';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);