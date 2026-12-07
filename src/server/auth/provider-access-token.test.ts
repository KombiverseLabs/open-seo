import { createClient, type Client } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type * as ProviderAccessTokenModule from "./provider-access-token";

vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));

const mocks = vi.hoisted(() => ({
  getAccessToken: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  getAuth: () => ({ api: { getAccessToken: mocks.getAccessToken } }),
}));

let client: Client;
let getProviderAccessToken: typeof ProviderAccessTokenModule.getProviderAccessToken;

beforeAll(async () => {
  client = createClient({ url: "file::memory:" });
  const testDb = drizzle(client);
  vi.doMock("@/db", () => ({ db: testDb }));
  vi.doMock("@/db/d1/client", () => ({ d1Db: testDb }));
  vi.doMock("@/db/pg/client", () => ({ pgDb: null }));

  await client.executeMultiple(`
    CREATE TABLE account (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  ({ getProviderAccessToken } = await import("./provider-access-token"));
});

afterAll(() => {
  client.close();
});

beforeEach(async () => {
  mocks.getAccessToken.mockReset();
  await client.execute("DELETE FROM account");
});

describe("getProviderAccessToken", () => {
  it("resolves the Better Auth account row id by (userId, providerId, providerAccountId)", async () => {
    await client.executeMultiple(`
      INSERT INTO account (id, account_id, provider_id, user_id, updated_at) VALUES
        ('row-gsc-a', 'google-sub-a', 'google-search-console', 'u1', 1000),
        ('row-ga4-a', 'google-sub-a', 'google-analytics', 'u1', 2000),
        ('row-gsc-other', 'google-sub-a', 'google-search-console', 'u2', 3000);
    `);
    mocks.getAccessToken.mockResolvedValue({ accessToken: "tok_gsc_a" });

    const token = await getProviderAccessToken({
      userId: "u1",
      providerId: "google-search-console",
      providerAccountId: "google-sub-a",
    });

    expect(token).toBe("tok_gsc_a");
    expect(mocks.getAccessToken).toHaveBeenCalledWith({
      body: {
        accountId: "row-gsc-a",
        userId: "u1",
      },
    });
  });

  it("picks the most recently updated grant for the user when providerAccountId is omitted", async () => {
    await client.executeMultiple(`
      INSERT INTO account (id, account_id, provider_id, user_id, updated_at) VALUES
        ('row-older', 'google-sub-old', 'google-search-console', 'u1', 1000),
        ('row-newer', 'google-sub-new', 'google-search-console', 'u1', 5000),
        ('row-other-user', 'google-sub-other', 'google-search-console', 'u2', 9000);
    `);
    mocks.getAccessToken.mockResolvedValue({ accessToken: "tok_newer" });

    const token = await getProviderAccessToken({
      userId: "u1",
      providerId: "google-search-console",
    });

    expect(token).toBe("tok_newer");
    expect(mocks.getAccessToken).toHaveBeenCalledWith({
      body: {
        accountId: "row-newer",
        userId: "u1",
      },
    });
  });

  it("fails closed when providerAccountId is an empty string", async () => {
    await client.executeMultiple(`
      INSERT INTO account (id, account_id, provider_id, user_id, updated_at) VALUES
        ('row-gsc-a', 'google-sub-a', 'google-search-console', 'u1', 1000);
    `);

    const token = await getProviderAccessToken({
      userId: "u1",
      providerId: "google-search-console",
      providerAccountId: "",
    });

    expect(token).toBeUndefined();
    expect(mocks.getAccessToken).not.toHaveBeenCalled();
  });

  it("normalizes an empty accessToken string to undefined", async () => {
    await client.executeMultiple(`
      INSERT INTO account (id, account_id, provider_id, user_id, updated_at) VALUES
        ('row-gsc-a', 'google-sub-a', 'google-search-console', 'u1', 1000);
    `);
    mocks.getAccessToken.mockResolvedValue({ accessToken: "" });

    const token = await getProviderAccessToken({
      userId: "u1",
      providerId: "google-search-console",
      providerAccountId: "google-sub-a",
    });

    expect(token).toBeUndefined();
  });

  it("returns undefined without calling getAccessToken when no matching grant exists", async () => {
    const token = await getProviderAccessToken({
      userId: "u1",
      providerId: "google-analytics",
      providerAccountId: "google-sub-missing",
    });

    expect(token).toBeUndefined();
    expect(mocks.getAccessToken).not.toHaveBeenCalled();
  });
});
