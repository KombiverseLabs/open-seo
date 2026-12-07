import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { account } from "@/db/schema";
import { getAuth } from "@/lib/auth";

/**
 * Resolves a stored Better Auth `account` row id from
 * `(userId, providerId, providerAccountId?)` and mints (or refreshes) an OAuth
 * access token through Better Auth's `getAccessToken` API.
 *
 * Better Auth 1.7 removed `providerId` from `/get-access-token` and matches
 * `body.accountId` against the Better Auth `account.id` primary key rather
 * than the provider's external `account.accountId` (e.g. Google `sub`).
 */
export async function getProviderAccessToken(opts: {
  userId: string;
  providerId: string;
  providerAccountId?: string;
}): Promise<string | undefined> {
  const conditions = [
    eq(account.userId, opts.userId),
    eq(account.providerId, opts.providerId),
  ];
  if (opts.providerAccountId !== undefined) {
    conditions.push(eq(account.accountId, opts.providerAccountId));
  }

  const [row] = await db
    .select({ id: account.id })
    .from(account)
    .where(and(...conditions))
    .orderBy(desc(account.updatedAt), desc(account.id))
    .limit(1);

  if (!row) {
    return undefined;
  }

  const result = await getAuth().api.getAccessToken({
    body: {
      accountId: row.id,
      userId: opts.userId,
    },
  });
  return result?.accessToken || undefined;
}
