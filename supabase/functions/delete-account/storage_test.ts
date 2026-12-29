import { listOwnedFiles } from "./storage.ts";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.121.0";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("lists nested files and paginates only within the user's folder", async () => {
  const calls: Array<{ path: string; offset: number }> = [];
  const storage = {
    from: (bucket: string) => {
      assert(
        bucket === "videos",
        "The function must only list the videos bucket.",
      );
      return {
        list: (path: string, options: { offset: number }) => {
          calls.push({ path, offset: options.offset });
          if (path === "user-1" && options.offset === 0) {
            return Promise.resolve({
              data: [
                ...Array.from({ length: 99 }, (_, index) => ({
                  id: `file-${index}`,
                  name: `video-${index}.mp4`,
                })),
                { id: null, name: "nested" },
              ],
              error: null,
            });
          }
          if (path === "user-1" && options.offset === 100) {
            return Promise.resolve({
              data: [{ id: "last-file", name: "last.mp4" }],
              error: null,
            });
          }
          if (path === "user-1/nested" && options.offset === 0) {
            return Promise.resolve({
              data: [{ id: "nested-file", name: "clip.webm" }],
              error: null,
            });
          }
          return Promise.resolve({ data: [], error: null });
        },
      };
    },
  } as unknown as SupabaseClient["storage"];

  const files = await listOwnedFiles(storage, "user-1");
  assert(files.length === 101, `Expected 101 files, got ${files.length}.`);
  assert(files.includes("user-1/last.mp4"), "The second page was not listed.");
  assert(
    files.includes("user-1/nested/clip.webm"),
    "A nested file was not listed.",
  );
  assert(
    calls.every(({ path }) => path === "user-1" || path.startsWith("user-1/")),
    "The function listed outside the requesting user's folder.",
  );
});

Deno.test("rejects object names that could escape the user's storage folder", async () => {
  const storage = {
    from: () => ({
      list: () =>
        Promise.resolve({
          data: [{ id: "unsafe", name: "../another-user/clip.mp4" }],
          error: null,
        }),
    }),
  } as unknown as SupabaseClient["storage"];

  let message = "";
  try {
    await listOwnedFiles(storage, "user-1");
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  assert(
    message.includes("could not be safely resolved"),
    "Unsafe storage paths must cause deletion to fail rather than cross account boundaries.",
  );
});
