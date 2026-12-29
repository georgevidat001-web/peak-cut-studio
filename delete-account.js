const $ = (selector) => document.querySelector(selector);
const supabaseScript = {
  src:
    "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js",
  integrity:
    "sha384-8iyj9fdzaHyaEbnrpV+/XO7DfQDpyCLUCXjvf8ZUSCdo2V6Tl2aFEkgp+PKsaN+p",
};

let client = null;
let currentUser = null;

function setStatus(message, isError = false) {
  const status = $("#delete-account-status");
  status.textContent = message;
  status.dataset.state = isError ? "error" : "info";
}

function renderSession(user) {
  currentUser = user;
  $("#delete-account-sign-in").hidden = Boolean(user);
  $("#delete-account-controls").hidden = !user;
  $("#delete-account-identity").textContent = user
    ? `Signed in as ${user.email || "your account"}.`
    : "";
}

function isPublicSupabaseKey(key) {
  if (typeof key !== "string") return false;
  if (key.startsWith("sb_publishable_")) return true;
  if (!key.startsWith("eyJ")) return false;
  try {
    const encodedPayload = key.split(".")[1];
    if (!encodedPayload) return false;
    const base64 = encodedPayload.replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(
      atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")),
    );
    return payload.role === "anon";
  } catch {
    return false;
  }
}

function loadSupabaseSdk() {
  return new Promise((resolve, reject) => {
    if (
      globalThis.supabase &&
      typeof globalThis.supabase.createClient === "function"
    ) {
      resolve(globalThis.supabase);
      return;
    }
    const script = document.createElement("script");
    script.src = supabaseScript.src;
    script.integrity = supabaseScript.integrity;
    script.crossOrigin = "anonymous";
    script.onload = () => {
      if (
        globalThis.supabase &&
        typeof globalThis.supabase.createClient === "function"
      ) resolve(globalThis.supabase);
      else {
        reject(
          new Error("The Supabase library loaded without its client API."),
        );
      }
    };
    script.onerror = () =>
      reject(
        new Error(
          "Could not load the account service. Check your connection and try again.",
        ),
      );
    document.head.append(script);
  });
}

$("#delete-account-sign-in").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  setStatus("Signing in...");
  try {
    const { error } = await client.auth.signInWithPassword({
      email: $("#delete-account-email").value.trim(),
      password: $("#delete-account-password").value,
    });
    if (error) throw error;
    form.reset();
  } catch (error) {
    console.error("Account deletion page sign-in failed.", error);
    setStatus(`Sign in failed: ${error.message}`, true);
  } finally {
    submit.disabled = false;
  }
});

$("#delete-account-button").addEventListener("click", async () => {
  if (!currentUser) {
    setStatus("Sign in before deleting your account.", true);
    return;
  }
  const confirmed = globalThis.confirm(
    "Permanently delete your account, profile, uploaded videos, posts, messages, and other account-linked app data? This cannot be undone.",
  );
  if (!confirmed) return;

  const button = $("#delete-account-button");
  button.disabled = true;
  setStatus("Deleting your account and uploaded videos...");
  try {
    const { error } = await client.functions.invoke("delete-account");
    if (error) throw error;

    const { error: signOutError } = await client.auth.signOut({
      scope: "local",
    });
    renderSession(null);
    if (signOutError) {
      console.error(
        "The deleted account's local session could not be cleared.",
        signOutError,
      );
      setStatus(
        "Your account was deleted, but this browser could not clear its saved session. Refresh this page before signing in again.",
        true,
      );
      return;
    }
    setStatus(
      "Your account and uploaded videos were deleted from the active service.",
    );
  } catch (error) {
    console.error("Account deletion failed.", error);
    setStatus(`Account deletion failed: ${error.message}`, true);
  } finally {
    button.disabled = false;
  }
});

async function initializeDeletionPage() {
  $("#delete-account-sign-in").hidden = true;
  try {
    const response = await fetch("./supabase-config.json", {
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(
        `Could not read Supabase configuration (HTTP ${response.status}).`,
      );
    }
    const config = await response.json();
    if (!config.supabaseUrl || !config.supabaseKey) {
      setStatus(
        "Account deletion is not available yet because the account service has not been configured.",
      );
      return;
    }

    const projectUrl = new URL(config.supabaseUrl);
    if (
      projectUrl.protocol !== "https:" || !projectUrl.hostname ||
      !isPublicSupabaseKey(config.supabaseKey)
    ) {
      throw new Error(
        "The account service configuration is invalid. Only an HTTPS project URL and public anon/publishable key are allowed.",
      );
    }

    const sdk = await loadSupabaseSdk();
    client = sdk.createClient(
      projectUrl.href.replace(/\/$/, ""),
      config.supabaseKey,
      {
        auth: {
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: true,
        },
      },
    );
    client.auth.onAuthStateChange((_event, session) =>
      renderSession(session?.user || null)
    );
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    renderSession(data.session?.user || null);
    setStatus(
      data.session?.user
        ? "Review the deletion details before continuing."
        : "Sign in with the account you want to delete.",
    );
  } catch (error) {
    console.error("The account deletion page could not initialize.", error);
    setStatus(`Account deletion is unavailable: ${error.message}`, true);
  }
}

initializeDeletionPage();
