// Ward local patch: PIN unlock, as Bitwarden's. The PIN goes through the vault's own key derivation (its KDF and
// settings, the email as salt), stretched like the master key, into a 64-byte key that wraps the vault's user key as an
// EncString (AES-256-CBC + HMAC, like the protected key). A wrong PIN fails the MAC.
//
// Stored:
//   local `pinUnlock`: { v: 1, persistent, fails, enc: { [accountId]: the PIN, encrypted with that vault's user key } }
//     enc lets a master-password unlock wrap the key again (after a browser restart, or too many wrong PINs) without
//     asking for the PIN; it opens only with the user key.
//   the wrapped user keys { [accountId]: EncString }: session `pinWrapped` (memory only, the default: after a browser
//     restart the master password is needed once; kept across locks, see coord.js clearSession), or with persistent
//     local `pinUnlock.wrapped` (survives restarts: anyone with the profile's files can then guess PINs offline, at the
//     KDF's cost per guess, which a short PIN doesn't survive for long).
import * as bw from './bw.js';

export const MIN_LENGTH = 4;
export const TRIES = 5; // wrong PINs in a row before the master password is needed
export const SESSION_KEY = 'pinWrapped';

const pinKey = async (code, a) => bw.stretch(await bw.makeMasterKey(code, a.email, a.kdf));

// a: the account ({ email, kdf }); userKey: its 64-byte user key.
export const wrap = async (code, a, userKey) => bw.encrypt(userKey, await pinKey(code, a));

export async function unwrap(code, a, wrapped) {
  let key;
  try {
    key = await bw.decrypt(wrapped, await pinKey(code, a));
  } catch (e) {
    if (e.message === 'MAC mismatch') throw new Error('Wrong PIN');
    throw e;
  }
  if (key.length !== 64) throw new Error('The PIN data is damaged; use the master password');
  return key;
}

// Counts a try before the PIN is checked, under the state lock: closing Ward half way, or trying in several windows at
// once, can't get past TRIES (upstream's fix in 0.30). Returns the saved record, or null when no try is left.
export const reserveTry = (local, withLock) => withLock(async () => {
  const { pinUnlock: rec } = await local.get('pinUnlock');
  const fails = (rec?.fails || 0) + 1;
  if (!rec || fails > TRIES) return null;
  const next = { ...rec, fails };
  await local.set({ pinUnlock: next });
  return next;
});

export const seal = (code, userKey) => bw.encrypt(code, userKey);
export const open = async (enc, userKey) => new TextDecoder().decode(await bw.decrypt(enc, userKey));
