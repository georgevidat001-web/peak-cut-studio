import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.121.0";

export async function listOwnedFiles(
  storage: SupabaseClient["storage"],
  userId: string,
): Promise<string[]> {
  const pendingFolders = [userId];
  const files: string[] = [];

  while (pendingFolders.length > 0) {
    const folder = pendingFolders.pop();
    if (!folder) continue;

    let offset = 0;
    while (true) {
      const { data, error } = await storage.from("videos").list(folder, {
        limit: 100,
        offset,
        sortBy: { column: "name", order: "asc" },
      });
      if (error) {
        throw new Error(`Could not list uploaded videos: ${error.message}`);
      }
      if (!data) throw new Error("Could not list uploaded videos.");

      for (const entry of data) {
        if (
          !entry.name || entry.name === "." || entry.name === ".." ||
          entry.name.includes("/")
        ) {
          throw new Error(
            "An uploaded video path could not be safely resolved.",
          );
        }
        const path = `${folder}/${entry.name}`;
        if (entry.id === null) pendingFolders.push(path);
        else files.push(path);
      }

      if (data.length < 100) break;
      offset += data.length;
    }
  }

  return files;
}
