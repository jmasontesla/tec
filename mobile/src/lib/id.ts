import * as Crypto from 'expo-crypto';

/** A new random, globally unique id (UUID v4). */
export function newId(): string {
  return Crypto.randomUUID();
}
