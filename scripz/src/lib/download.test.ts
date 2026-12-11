import { describe, expect, it } from "vitest";
import { downloadServiceUrl, parseDownloadHash } from "./download";

describe("download URL contract", () => {
  it("encodes a public URL and quality for the local helper", () => {
    expect(downloadServiceUrl("https://example.com/watch?v=1", "720")).toBe(
      "http://127.0.0.1:47831/Sari/#download=https%3A%2F%2Fexample.com%2Fwatch%3Fv%3D1&quality=720",
    );
  });
  it("parses hash values synchronously and defaults invalid quality", () => {
    expect(parseDownloadHash("#download=https%3A%2F%2Fexample.com%2Fa&quality=1080")).toEqual({
      url: "https://example.com/a",
      quality: "1080",
    });
    expect(parseDownloadHash("#download=https%3A%2F%2Fexample.com%2Fa&quality=bad").quality).toBe("best");
  });
});
