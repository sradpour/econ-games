// Assignment mode: a signed-in student starts an attempt or plays a round. Called from the browser:
//   POST { action: 'start' | 'decide', session_id, attempt_id?, round_no?, decision? }
// Deploy with JWT verification ON.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { runSolo } from '../_shared/solo-runner.js';

const url = Deno.env.get('SUPABASE_URL')!;
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const auth = { persistSession: false, autoRefreshToken: false };
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

type Client = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> };
const caller = (c: Client) => ({
  async rpc(fn: string, args: Record<string, unknown>) {
    const { data, error } = await c.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  },
});
const service = caller(createClient(url, serviceKey, { auth }) as unknown as Client);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const user = caller(createClient(url, anonKey, { auth, global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } }) as unknown as Client);
  try {
    return json(await runSolo({ user, service }, body));
  } catch (e) {
    const err = e as Error & { field?: string };
    console.error('assignment', body.action, body.session_id, err.message);
    return json({ error: err.message, field: err.field ?? null }, 400);
  }
});
