import { appMode } from '../config/firebase';
import { FirestoreRepository } from './firestoreRepository';
import { LocalRepository } from './localRepository';
import type { Repository } from './repository';

let repo: Repository | null = null;

export function getRepository(): Repository {
  if (!repo) repo = appMode === 'firebase' ? new FirestoreRepository() : new LocalRepository();
  return repo;
}

export * from './repository';
export * from './types';
