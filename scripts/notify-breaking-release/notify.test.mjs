import assert from "node:assert/strict";
import test from "node:test";
import { submitReviewDraft } from "./notify.mjs";

test("submitReviewDraft posts payload with Bearer token and trailing-slash normalization", async () => {
  let capturedUrl = "";
  let capturedInit = null;

  const result = await submitReviewDraft({
    reviewUrl: "https://breaking-release-relay.example.workers.dev///",
    reviewToken: "secret-token",
    repo: "magicblock-labs/ephemeral-rollups-sdk",
    productName: "Ephemeral Rollups SDK",
    tag: "v0.20.0",
    releaseUrl: "https://github.com/magicblock-labs/ephemeral-rollups-sdk/releases/tag/v0.20.0",
    breakingText: "- Renamed foo() to bar().",
    allowReopen: true,
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return new Response(
        JSON.stringify({ status: "pending", draftId: "magicblock-labs/ephemeral-rollups-sdk#v0.20.0" }),
        { status: 201, headers: { "content-type": "application/json" } }
      );
    },
  });

  assert.equal(capturedUrl, "https://breaking-release-relay.example.workers.dev/api/drafts");
  assert.equal(capturedInit.method, "POST");
  assert.equal(capturedInit.headers.authorization, "Bearer secret-token");
  assert.deepEqual(JSON.parse(capturedInit.body), {
    repo: "magicblock-labs/ephemeral-rollups-sdk",
    productName: "Ephemeral Rollups SDK",
    tag: "v0.20.0",
    releaseUrl: "https://github.com/magicblock-labs/ephemeral-rollups-sdk/releases/tag/v0.20.0",
    breakingText: "- Renamed foo() to bar().",
    allowReopen: true,
  });
  assert.equal(result.status, "pending");
});

test("submitReviewDraft requires BREAKING_REVIEW_URL and BREAKING_REVIEW_TOKEN", async () => {
  await assert.rejects(
    submitReviewDraft({
      reviewUrl: "",
      reviewToken: "secret",
      repo: "magicblock-labs/hydra",
      productName: "Hydra",
      tag: "v0.3.0",
      releaseUrl: "https://github.com/magicblock-labs/hydra/releases/tag/v0.3.0",
      breakingText: "- Change",
    }),
    /BREAKING_REVIEW_URL is required/
  );

  await assert.rejects(
    submitReviewDraft({
      reviewUrl: "https://relay.example.dev",
      reviewToken: "",
      repo: "magicblock-labs/hydra",
      productName: "Hydra",
      tag: "v0.3.0",
      releaseUrl: "https://github.com/magicblock-labs/hydra/releases/tag/v0.3.0",
      breakingText: "- Change",
    }),
    /BREAKING_REVIEW_TOKEN is required/
  );
});

test("submitReviewDraft surfaces error details on non-2xx responses and rejects non-JSON 2xx responses", async () => {
  await assert.rejects(
    submitReviewDraft({
      reviewUrl: "https://relay.example.dev",
      reviewToken: "bad",
      repo: "magicblock-labs/hydra",
      productName: "Hydra",
      tag: "v0.3.0",
      releaseUrl: "https://github.com/magicblock-labs/hydra/releases/tag/v0.3.0",
      breakingText: "- Change",
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
    }),
    /401.*Unauthorized/
  );

  await assert.rejects(
    submitReviewDraft({
      reviewUrl: "https://relay.example.dev",
      reviewToken: "good",
      repo: "magicblock-labs/hydra",
      productName: "Hydra",
      tag: "v0.3.0",
      releaseUrl: "https://github.com/magicblock-labs/hydra/releases/tag/v0.3.0",
      breakingText: "- Change",
      fetchImpl: async () =>
        new Response("<html><body>Access login</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    }),
    /unexpected non-JSON response/
  );
});
