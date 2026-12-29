import { createClient } from "https://esm.sh/@supabase/supabase-js@2.121.0";
import { listOwnedFiles } from "./storage.ts";

const allowedOrigins = new Set([
  "https://georgevidat001-web.github.io",
  "http://127.0.0.1:5000",
]);

function corsHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  });
  if (origin && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return headers;
}

function jsonResponse(
  status: number,
  body: Record<string, boolean | string>,
  origin: string | null,
): Response {
  const headers = corsHeaders(origin);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigins.has(origin)) {
    return jsonResponse(403, {
      error: "This account deletion request is not allowed from this website.",
    }, null);
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  if (request.method !== "POST") {
    return jsonResponse(
      405,
      { error: "Use POST to request account deletion." },
      origin,
    );
  }

  const token = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)
    ?.[1];
  if (!token) {
    return jsonResponse(
      401,
      { error: "Sign in before deleting your account." },
      origin,
    );
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error(
      "Account deletion is missing required Supabase environment variables.",
    );
    return jsonResponse(
      500,
      { error: "Account deletion is not configured." },
      origin,
    );
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
  let userId: string;
  try {
    const { data, error } = await userClient.auth.getUser();
    if (error || !data.user) {
      return jsonResponse(401, {
        error: "Your session is invalid or expired. Sign in again.",
      }, origin);
    }
    userId = data.user.id;
  } catch (error) {
    console.error("The account deletion token could not be verified.", error);
    return jsonResponse(503, {
      error: "Could not verify your session. Try again.",
    }, origin);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
  try {
    const files = await listOwnedFiles(adminClient.storage, userId);
    for (let index = 0; index < files.length; index += 100) {
      const { error } = await adminClient.storage.from("videos").remove(
        files.slice(index, index + 100),
      );
      if (error) {
        throw new Error(`Could not remove uploaded videos: ${error.message}`);
      }
    }

    const { error } = await adminClient.auth.admin.deleteUser(userId, false);
    if (error) {
      throw new Error(`Could not delete the account: ${error.message}`);
    }

    return jsonResponse(200, { deleted: true }, origin);
  } catch (error) {
    console.error("Account deletion failed.", error);
    return jsonResponse(500, {
      error:
        "Deletion could not be confirmed. Sign in again to check before retrying.",
    }, origin);
  }
});
