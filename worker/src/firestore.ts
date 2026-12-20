/** Firestore REST API の最小クライアント（サーバー権限。Security Rules は適用されない） */

type Value =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string }
  | { mapValue: { fields?: Record<string, Value> } }
  | { arrayValue: { values?: Value[] } };

export type Doc = { id: string; path: string; data: Record<string, unknown> };

export function decodeValue(v: Value): unknown {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return Date.parse(v.timestampValue);
  if ('mapValue' in v) return decodeFields(v.mapValue.fields ?? {});
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(decodeValue);
  return undefined;
}

function decodeFields(fields: Record<string, Value>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) out[k] = decodeValue(v);
  return out;
}

function encodeValue(v: unknown): Value {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeValue) } };
  if (typeof v === 'object') {
    const fields: Record<string, Value> = {};
    for (const [k, x] of Object.entries(v)) fields[k] = encodeValue(x);
    return { mapValue: { fields } };
  }
  throw new Error('unsupported value');
}

interface RawDoc {
  name: string;
  fields?: Record<string, Value>;
}

export class FirestoreClient {
  private readonly root: string;

  constructor(
    projectId: string,
    private readonly getToken: () => Promise<string>,
    private readonly fetchImpl: typeof fetch = fetch,
    emulatorHost?: string,
  ) {
    const host = emulatorHost ? `http://${emulatorHost}` : 'https://firestore.googleapis.com';
    this.root = `${host}/v1/projects/${projectId}/databases/(default)/documents`;
  }

  private async req(url: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.getToken();
    // Workers では fetch をオブジェクトのメソッドとして呼ぶと Illegal invocation になるため、取り出してから呼ぶ
    const f = this.fetchImpl;
    return f(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
  }

  private toDoc(raw: RawDoc): Doc {
    const path = raw.name.split('/documents/')[1];
    return { id: path.split('/').pop()!, path, data: decodeFields(raw.fields ?? {}) };
  }

  private static check(path: string) {
    if (!/^[A-Za-z0-9_\-/]+$/.test(path) || path.includes('//')) throw new Error('invalid path');
  }

  async get(path: string): Promise<Doc | null> {
    FirestoreClient.check(path);
    const res = await this.req(`${this.root}/${path}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`firestore get ${res.status}`);
    return this.toDoc((await res.json()) as RawDoc);
  }

  async list(collectionPath: string): Promise<Doc[]> {
    FirestoreClient.check(collectionPath);
    const out: Doc[] = [];
    let pageToken = '';
    for (let i = 0; i < 50; i++) {
      const res = await this.req(`${this.root}/${collectionPath}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
      if (!res.ok) throw new Error(`firestore list ${res.status}`);
      const json = (await res.json()) as { documents?: RawDoc[]; nextPageToken?: string };
      out.push(...(json.documents ?? []).map((d) => this.toDoc(d)));
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }
    return out;
  }

  /** 単純な等価フィルタのクエリ（collectionGroup にも対応） */
  async query(collectionId: string, opts: { allDescendants?: boolean; where?: [string, unknown][] } = {}): Promise<Doc[]> {
    const filters = (opts.where ?? []).map(([field, value]) => ({
      fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: encodeValue(value) },
    }));
    const structuredQuery: Record<string, unknown> = { from: [{ collectionId, allDescendants: !!opts.allDescendants }] };
    if (filters.length === 1) structuredQuery.where = filters[0];
    else if (filters.length > 1) structuredQuery.where = { compositeFilter: { op: 'AND', filters } };
    const res = await this.req(`${this.root}:runQuery`, { method: 'POST', body: JSON.stringify({ structuredQuery }) });
    if (!res.ok) throw new Error(`firestore query ${res.status}`);
    const rows = (await res.json()) as { document?: RawDoc }[];
    return rows.filter((r) => r.document).map((r) => this.toDoc(r.document!));
  }

  async set(path: string, data: Record<string, unknown>): Promise<void> {
    FirestoreClient.check(path);
    const fields: Record<string, Value> = {};
    for (const [k, v] of Object.entries(data)) fields[k] = encodeValue(v);
    const res = await this.req(`${this.root}/${path}`, { method: 'PATCH', body: JSON.stringify({ fields }) });
    if (!res.ok) throw new Error(`firestore set ${res.status}`);
  }

  async delete(path: string): Promise<void> {
    FirestoreClient.check(path);
    const res = await this.req(`${this.root}/${path}`, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) throw new Error(`firestore delete ${res.status}`);
  }
}
