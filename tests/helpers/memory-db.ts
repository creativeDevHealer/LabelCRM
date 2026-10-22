/**
 * In-memory stand-in for a Supabase database, for tests that need real
 * read-after-write behaviour (insert then select, delete then restore…).
 *
 * One `MemoryDb` holds the tables; `client(policy)` returns a Supabase-like
 * client over it. A policy simulates RLS for that client: `read` filters what
 * select/update/delete can see, `write` decides which rows delete/update may
 * touch (rows it refuses are silently skipped, like PostgREST). The admin
 * client is just a client with no policy.
 *
 * Constraints: primary keys (default "id", per table override) raise 23505 on
 * duplicate inserts; `fks` raise 23503 when a referenced row is missing.
 */

export type Row = Record<string, unknown>;
type PgError = { message: string; code?: string; details?: string };

export type Policy = {
  read?: (table: string, row: Row) => boolean;
  write?: (table: string, row: Row) => boolean;
};

export type Fk = { table: string; column: string; ref: string };

/** ON DELETE behaviour of `child.column` → `parent.id`. */
export type OnDelete = {
  parent: string;
  child: string;
  column: string;
  mode: "cascade" | "set null";
};

export class MemoryDb {
  tables: Record<string, Row[]> = {};
  primaryKeys: Record<string, string[]> = {};
  fks: Fk[] = [];
  onDelete: OnDelete[] = [];
  /** Extra (partial) unique indexes: enforced when every column is non-null. */
  uniques: { table: string; columns: string[]; name: string }[] = [];
  /** BEFORE INSERT triggers, per table (may mutate the row). */
  beforeInsert: Record<string, (row: Row) => void> = {};
  /** `generated always … stored` columns, per table: like Postgres, an insert
   *  that writes one (any value, even null) is refused. */
  generatedColumns: Record<string, string[]> = {};
  /** Force an operation to fail: `${table}:${op}` → error message. */
  failOn: Record<string, string> = {};
  /** users that exist in auth.users (for auth.admin.getUserById). */
  users = new Set<string>();
  storage: Record<string, Set<string>> = {};
  removedObjects: string[] = [];
  rpcHandlers: Record<string, (args: Record<string, unknown>) => unknown> = {};
  /** Every operation, for assertions ("never touched billing_usage_counters"). */
  log: { table: string; op: string }[] = [];

  table(name: string): Row[] {
    if (!this.tables[name]) this.tables[name] = [];
    return this.tables[name];
  }

  seed(name: string, rows: Row[]) {
    this.table(name).push(...rows.map((r) => ({ ...r })));
  }

  pk(table: string): string[] {
    return this.primaryKeys[table] ?? ["id"];
  }

  addObject(bucket: string, path: string) {
    if (!this.storage[bucket]) this.storage[bucket] = new Set();
    this.storage[bucket].add(path);
  }

  client(policy: Policy = {}, claims: Record<string, unknown> = {}) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const db = this;
    return {
      from: (table: string) => new Query(db, table, policy),
      rpc: async (name: string, args: Record<string, unknown>) => {
        const h = db.rpcHandlers[name];
        if (!h) return { data: null, error: { message: `no rpc ${name}` } };
        return { data: h(args), error: null };
      },
      auth: {
        getClaims: async () => ({ data: { claims } }),
        admin: {
          getUserById: async (id: string) =>
            db.users.has(id)
              ? { data: { user: { id } }, error: null }
              : { data: { user: null }, error: { message: "User not found" } },
        },
      },
      storage: {
        from: (bucket: string) => ({
          list: async (prefix: string) => {
            const all = Array.from(db.storage[bucket] ?? []);
            const names = all
              .filter((p) => p.startsWith(`${prefix}/`))
              .map((p) => p.slice(prefix.length + 1))
              .filter((n) => !n.includes("/"));
            return { data: names.map((name) => ({ name, id: `obj-${name}` })), error: null };
          },
          remove: async (paths: string[]) => {
            for (const p of paths) {
              db.storage[bucket]?.delete(p);
              db.removedObjects.push(`${bucket}/${p}`);
            }
            return { data: [], error: null };
          },
        }),
      },
    };
  }
}

type Filter = (r: Row) => boolean;

class Query {
  private op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  private filters: Filter[] = [];
  private payload: Row[] = [];
  private patch: Row = {};
  private returning = false;
  private columns = "*";
  private orderBy: { col: string; asc: boolean }[] = [];
  private from_: number | null = null;
  private to_: number | null = null;
  private limit_: number | null = null;
  private conflict: { key: string[]; ignore: boolean } | null = null;

  constructor(
    private db: MemoryDb,
    private tableName: string,
    private policy: Policy,
  ) {}

  select(columns = "*") {
    if (this.op === "select") this.columns = columns;
    else this.returning = true;
    return this;
  }
  insert(rows: Row | Row[]) {
    this.op = "insert";
    this.payload = (Array.isArray(rows) ? rows : [rows]).map((r) => ({ ...r }));
    return this;
  }
  upsert(rows: Row | Row[], opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
    this.op = "upsert";
    this.payload = (Array.isArray(rows) ? rows : [rows]).map((r) => ({ ...r }));
    this.conflict = {
      key: (opts.onConflict ?? "id").split(",").map((s) => s.trim()),
      ignore: !!opts.ignoreDuplicates,
    };
    return this;
  }
  update(patch: Row) {
    this.op = "update";
    this.patch = patch;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(col: string, val: unknown) {
    this.filters.push((r) => r[col] === val);
    return this;
  }
  neq(col: string, val: unknown) {
    this.filters.push((r) => r[col] !== val);
    return this;
  }
  in(col: string, vals: unknown[]) {
    this.filters.push((r) => vals.includes(r[col]));
    return this;
  }
  is(col: string, val: unknown) {
    this.filters.push((r) => (r[col] ?? null) === val);
    return this;
  }
  lte(col: string, val: string) {
    this.filters.push((r) => String(r[col]) <= val);
    return this;
  }
  order(col: string, opts: { ascending?: boolean } = {}) {
    this.orderBy.push({ col, asc: opts.ascending !== false });
    return this;
  }
  range(from: number, to: number) {
    this.from_ = from;
    this.to_ = to;
    return this;
  }
  limit(n: number) {
    this.limit_ = n;
    return this;
  }
  maybeSingle() {
    return this.exec().then((r) => ({
      ...r,
      data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data,
    }));
  }
  single() {
    return this.maybeSingle();
  }
  then<T>(resolve: (v: { data: unknown; error: PgError | null }) => T, reject?: (e: unknown) => T) {
    return this.exec().then(resolve, reject);
  }

  private visible(): Row[] {
    const rows = this.db.table(this.tableName);
    const read = this.policy.read;
    return rows.filter(
      (r) => (!read || read(this.tableName, r)) && this.filters.every((f) => f(r)),
    );
  }

  private project(rows: Row[]): Row[] {
    if (this.columns === "*" || !this.columns) return rows.map((r) => ({ ...r }));
    const cols = this.columns.split(",").map((c) => c.trim());
    return rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]])));
  }

  private fkError(row: Row): PgError | null {
    for (const fk of this.db.fks) {
      if (fk.table !== this.tableName) continue;
      const v = row[fk.column];
      if (v === null || v === undefined) continue;
      if (fk.ref === "auth.users") {
        if (!this.db.users.has(String(v))) {
          return {
            code: "23503",
            message: `insert or update on table "${this.tableName}" violates foreign key constraint "${this.tableName}_${fk.column}_fkey"`,
            details: `Key (${fk.column})=(${String(v)}) is not present in table "users".`,
          };
        }
        continue;
      }
      if (!this.db.table(fk.ref).some((r) => r.id === v)) {
        return {
          code: "23503",
          message: `insert or update on table "${this.tableName}" violates foreign key constraint "${this.tableName}_${fk.column}_fkey"`,
        };
      }
    }
    return null;
  }

  private applyOnDelete(parent: string, ids: unknown[]) {
    for (const rule of this.db.onDelete) {
      if (rule.parent !== parent) continue;
      const rows = this.db.table(rule.child);
      if (rule.mode === "set null") {
        for (const r of rows) if (ids.includes(r[rule.column])) r[rule.column] = null;
      } else {
        const gone = rows.filter((r) => ids.includes(r[rule.column]));
        this.db.tables[rule.child] = rows.filter((r) => !gone.includes(r));
        this.applyOnDelete(rule.child, gone.map((r) => r.id));
      }
    }
  }

  private async exec(): Promise<{ data: unknown; error: PgError | null }> {
    this.db.log.push({ table: this.tableName, op: this.op });
    const forced = this.db.failOn[`${this.tableName}:${this.op}`];
    if (forced) return { data: null, error: { message: forced } };
    const table = this.db.table(this.tableName);
    if (this.op === "select") {
      let rows = this.visible();
      for (const o of [...this.orderBy].reverse()) {
        rows = [...rows].sort((a, b) => {
          const x = String(a[o.col] ?? "");
          const y = String(b[o.col] ?? "");
          return o.asc ? x.localeCompare(y) : y.localeCompare(x);
        });
      }
      if (this.from_ !== null && this.to_ !== null) rows = rows.slice(this.from_, this.to_ + 1);
      if (this.limit_ !== null) rows = rows.slice(0, this.limit_);
      return { data: this.project(rows), error: null };
    }
    if (this.op === "insert" || this.op === "upsert") {
      const key = this.conflict?.key ?? this.db.pk(this.tableName);
      const same = (a: Row, b: Row) => key.every((k) => a[k] === b[k]);
      const toInsert: Row[] = [];
      for (const row of this.payload) {
        if (table.some((r) => same(r, row)) || toInsert.some((r) => same(r, row))) {
          if (this.op === "upsert" && this.conflict?.ignore) continue;
          return {
            data: null,
            error: {
              code: "23505",
              message: `duplicate key value violates unique constraint "${this.tableName}_pkey"`,
            },
          };
        }
        const generated = (this.db.generatedColumns[this.tableName] ?? []).find((c) =>
          Object.prototype.hasOwnProperty.call(row, c),
        );
        if (generated) {
          return {
            data: null,
            error: {
              code: "428C9",
              message: `cannot insert a non-DEFAULT value into column "${generated}"`,
            },
          };
        }
        const fk = this.fkError(row);
        if (fk) return { data: null, error: fk };
        this.db.beforeInsert[this.tableName]?.(row);
        for (const u of this.db.uniques) {
          if (u.table !== this.tableName) continue;
          if (u.columns.some((c) => row[c] === null || row[c] === undefined)) continue;
          const clash = [...table, ...toInsert].some((r) =>
            u.columns.every((c) => r[c] === row[c]),
          );
          if (clash) {
            return {
              data: null,
              error: {
                code: "23505",
                message: `duplicate key value violates unique constraint "${u.name}"`,
              },
            };
          }
        }
        toInsert.push(row);
      }
      table.push(...toInsert);
      return { data: this.returning ? this.project(toInsert) : null, error: null };
    }
    const write = this.policy.write;
    const targets = this.visible().filter((r) => !write || write(this.tableName, r));
    if (this.op === "update") {
      for (const r of targets) Object.assign(r, this.patch);
      return { data: this.returning ? this.project(targets) : null, error: null };
    }
    // delete
    this.db.tables[this.tableName] = table.filter((r) => !targets.includes(r));
    this.applyOnDelete(this.tableName, targets.map((r) => r.id));
    return { data: this.returning ? this.project(targets) : null, error: null };
  }
}
