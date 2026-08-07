import { describe, it, expect } from "vitest";
import {
  AVATAR_ACCEPT,
  AVATAR_MAX_BYTES,
  avatarFileError,
} from "@/lib/avatar-image";

/** Minimal File stand-in — jsdom isn't installed, and only these three
 *  properties are read. */
function file(name: string, type: string, size = 1024): File {
  return { name, type, size } as File;
}

describe("avatarFileError", () => {
  it("accepts the formats the cropper can rasterise", () => {
    expect(avatarFileError(file("me.jpg", "image/jpeg"))).toBeNull();
    expect(avatarFileError(file("me.png", "image/png"))).toBeNull();
    expect(avatarFileError(file("me.webp", "image/webp"))).toBeNull();
  });

  it("rejects GIF with a reason, not a generic 'unsupported format'", () => {
    // Someone who deliberately picked a GIF already knows it's a GIF; the
    // message has to explain that it would be flattened to one frame.
    const msg = avatarFileError(file("dance.gif", "image/gif"));
    expect(msg).toContain("GIF");
    expect(msg).toContain("פריים");
  });

  it("rejects a GIF whose MIME type is missing", () => {
    // Some file managers hand over an empty `type`; the extension still tells
    // us, and an unchecked GIF is exactly the bug being fixed.
    expect(avatarFileError(file("dance.gif", ""))).toContain("GIF");
  });

  it("rejects HEIC with conversion advice", () => {
    // Only Safari decodes HEIC in a canvas — accepting it would work for the
    // author and fail silently for everyone else.
    for (const f of [
      file("photo.heic", "image/heic"),
      file("photo.HEIF", ""),
    ]) {
      expect(avatarFileError(f)).toContain("HEIC");
    }
  });

  it("falls back to the extension when the MIME type is empty", () => {
    expect(avatarFileError(file("me.png", ""))).toBeNull();
    expect(avatarFileError(file("notes.txt", ""))).not.toBeNull();
  });

  it("rejects non-images picked through the OS 'All Files' escape hatch", () => {
    // `accept` is only a filter hint, which is why this re-check exists.
    expect(avatarFileError(file("report.pdf", "application/pdf"))).not.toBeNull();
    expect(avatarFileError(file("clip.mp4", "video/mp4"))).not.toBeNull();
  });

  it("enforces the size cap, and only above it", () => {
    expect(avatarFileError(file("big.png", "image/png", AVATAR_MAX_BYTES))).toBeNull();
    expect(
      avatarFileError(file("big.png", "image/png", AVATAR_MAX_BYTES + 1)),
    ).toContain("MB");
  });

  it("keeps the accept attribute in step with what validation allows", () => {
    // A drifting pair means the OS dialog offers files the app then refuses.
    for (const type of AVATAR_ACCEPT.split(",")) {
      expect(avatarFileError(file(`x.${type.split("/")[1]}`, type))).toBeNull();
    }
    expect(AVATAR_ACCEPT).not.toContain("gif");
  });
});
