import type { Request } from 'express';
import { supabase } from './supabase';

/** Verify the Supabase access token in `Authorization: Bearer …`; returns the user id or null. */
export async function userIdFromToken(req: Request): Promise<string | null> {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return null;
  const { data, error } = await supabase.auth.getUser(token);
  return error || !data?.user ? null : data.user.id;
}
