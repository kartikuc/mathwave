/** Tiny IndexedDB wrapper for projects, audio buffers and presets. */
import type { Project, SynthPatch } from '../state/types';
import type { StoredAudio } from '../audio/buffers';

const DB_NAME = 'mathwave';
const VERSION = 1;
type StoreName = 'projects' | 'audio' | 'presets' | 'meta';

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        for (const s of ['projects', 'audio', 'presets', 'meta']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
}

async function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

export const idbGet = <T,>(store: StoreName, key: string) => tx<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
export const idbPut = (store: StoreName, key: string, val: unknown) => tx(store, 'readwrite', (s) => s.put(val, key));
export const idbDel = (store: StoreName, key: string) => tx(store, 'readwrite', (s) => s.delete(key));
export async function idbAll<T>(store: StoreName): Promise<{ key: string; value: T }[]> {
  const d = await db();
  return new Promise((res, rej) => {
    const out: { key: string; value: T }[] = [];
    const t = d.transaction(store, 'readonly');
    const r = t.objectStore(store).openCursor();
    r.onsuccess = () => {
      const c = r.result;
      if (c) { out.push({ key: String(c.key), value: c.value as T }); c.continue(); } else res(out);
    };
    r.onerror = () => rej(r.error);
  });
}

export interface SavedProjectMeta { id: string; name: string; updatedAt: number }

export function audioIdsIn(p: Project): string[] {
  const ids = new Set<string>();
  p.tracks.forEach((t) => t.clips.forEach((c) => c.audioId && ids.add(c.audioId)));
  return [...ids];
}

export async function saveProject(p: Project, audio: (id: string) => StoredAudio | undefined, key = p.id) {
  for (const id of audioIdsIn(p)) {
    const a = audio(id);
    if (a && !(await idbGet('audio', id))) await idbPut('audio', id, a);
  }
  await idbPut('projects', key, p);
}

export async function loadProject(key: string): Promise<{ project: Project; audio: StoredAudio[] } | null> {
  const project = await idbGet<Project>('projects', key);
  if (!project) return null;
  const audio: StoredAudio[] = [];
  for (const id of audioIdsIn(project)) {
    const a = await idbGet<StoredAudio>('audio', id);
    if (a) audio.push(a);
  }
  return { project, audio };
}

export async function listProjects(): Promise<SavedProjectMeta[]> {
  const all = await idbAll<Project>('projects');
  return all.filter((x) => x.key !== 'autosave').map((x) => ({ id: x.key, name: x.value.name, updatedAt: x.value.updatedAt })).sort((a, b) => b.updatedAt - a.updatedAt);
}

export interface SavedPreset { id: string; name: string; patch: SynthPatch; createdAt: number }
export const savePreset = (pr: SavedPreset) => idbPut('presets', pr.id, pr);
export const listPresets = async () => (await idbAll<SavedPreset>('presets')).map((x) => x.value).sort((a, b) => b.createdAt - a.createdAt);
export const deletePreset = (id: string) => idbDel('presets', id);

/** Export a project + its audio as a portable JSON file. */
export function projectToFile(p: Project, audio: (id: string) => StoredAudio | undefined): Blob {
  const aud = audioIdsIn(p).map((id) => audio(id)).filter(Boolean).map((a) => ({
    id: a!.id, name: a!.name, sampleRate: a!.sampleRate,
    channels: a!.channels.map((c) => b64(new Uint8Array(c.buffer, c.byteOffset, c.byteLength))),
  }));
  return new Blob([JSON.stringify({ format: 'mathwave-project', version: 1, project: p, audio: aud })], { type: 'application/json' });
}

export function projectFromFile(text: string): { project: Project; audio: StoredAudio[] } {
  const j = JSON.parse(text);
  if (j.format !== 'mathwave-project') throw new Error('Not a MathWave project file');
  const audio: StoredAudio[] = (j.audio ?? []).map((a: { id: string; name: string; sampleRate: number; channels: string[] }) => ({
    id: a.id, name: a.name, sampleRate: a.sampleRate,
    channels: a.channels.map((s) => { const u = unb64(s); return new Float32Array(u.buffer, u.byteOffset, u.byteLength / 4); }),
  }));
  return { project: j.project, audio };
}

function b64(u: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const u = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
