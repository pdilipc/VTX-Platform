interface Downloads { save(r: { filename: string; data: Blob }): Promise<unknown> }
type Host = { claude?: { use?(name: "downloads"): Promise<Downloads | null> } };

/** Saves a file. The shared preview has to ask its host page to do it. */
export async function saveFile(filename: string, data: BlobPart, type: string): Promise<void> {
  const blob = new Blob([data], { type });
  const use = (window as unknown as Host).claude?.use;
  if (use) {
    const downloads = await use("downloads");
    if (!downloads) throw new Error("This preview cannot save files here. Open it in a browser on a computer.");
    try { await downloads.save({ filename, data: blob }); } catch (e) { if ((e as { code?: string }).code !== "declined") throw new Error("The file could not be saved here. Open the preview in a browser on a computer."); }
    return;
  }
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
