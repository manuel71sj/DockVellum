import { config } from "dotenv";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { hashPassword } from "../lib/password";
import * as schema from "./schema";

config({ path: ".env.local" });
config({ path: ".env" });

async function seed() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL environment variable is not set.");
  }

  const email = (process.env.ADMIN_EMAIL ?? "admin@dockvellum.local")
    .trim()
    .toLowerCase();
  const password = process.env.ADMIN_PASSWORD ?? "admin1234!";
  const name = (process.env.ADMIN_NAME ?? "시스템 관리자").trim();

  if (!email || !password || !name) {
    throw new Error("ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME must not be empty.");
  }

  const client = postgres(databaseUrl, { max: 1 });
  const db = drizzle(client, { schema });

  try {
    const passwordHash = await hashPassword(password);

    const inserted = await db
      .insert(schema.users)
      .values({
        email,
        name,
        passwordHash,
        role: "ADMIN",
        canCreateSpace: true,
      })
      .onConflictDoNothing({ target: schema.users.email })
      .returning({
        id: schema.users.id,
        email: schema.users.email,
      });

    if (inserted.length > 0) {
      console.log(`Initial admin account created: ${inserted[0].email}`);
    } else {
      console.log(`Admin account already exists, skipping: ${email}`);
    }
  } finally {
    await client.end();
  }
}

seed().catch((error) => {
  console.error("Failed to seed initial admin account:", error);
  process.exit(1);
});
