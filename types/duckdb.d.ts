declare module "duckdb" {
  export class Database {
    constructor(path: string);
    connect(): Connection;
    close(cb: (err: Error | null) => void): void;
    all(sql: string, cb: (err: Error | null, rows: unknown[]) => void): void;
  }
  export class Connection {
    all(sql: string, ...args: unknown[]): void;
    run(sql: string, ...args: unknown[]): void;
    close(cb: (err: Error | null) => void): void;
  }
  const duckdb: { Database: typeof Database };
  export default duckdb;
}
