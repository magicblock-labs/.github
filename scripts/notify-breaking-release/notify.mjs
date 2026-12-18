import { appendFileSync, readFileSync } from "node:fs";
import { extractBreakingChanges } from "./parse-breaking.mjs";

function appendSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  appendFileSync(summaryPath, `${markdown}\n`);
}

function loadPublishedRelease(env = process.env) {
  const eventName = (env.EVENT_NAME || "").trim();
  if (eventName !== "release") {
    return { skippedReason: `event \`${eventName || "unknown"}\` is not \`release\`` };
  }

  const eventPayload = env.GITHUB_EVENT_PATH
    ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"))
    : {};

  if (eventPayload.action && eventPayload.action !== "published") {
    return { skippedReason: `release action \`${String(eventPayload.action)}\`` };
  }

  if (!eventPayload.release) {
    throw new Error("Release event payload is missing release metadata.");
  }

  return { release: eventPayload.release };
}

async function submitReviewDraft({
  reviewUrl,
  reviewToken,
  repo,
  productName,
  tag,
  releaseUrl,
  breakingText,
}) {
  const baseUrl = String(reviewUrl || "").trim().replace(/\/+$/, "");
  const token = String(reviewToken || "").trim();

  if (!baseUrl) {
    throw new Error("BREAKING_REVIEW_URL is required to submit breaking release drafts for Slack review");
  }
  if (!token) {
    throw new Error("BREAKING_REVIEW_TOKEN is required to submit breaking release drafts for Slack review");
  }
  if (!repo) {
    throw new Error("GITHUB_REPOSITORY is required to submit breaking release drafts");
  }

  const response = await fetch(`${baseUrl}/api/drafts`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      repo,
      productName,
      tag,
      releaseUrl,
      breakingText,
      allowReopen: false,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const desc = data?.error || response.statusText || "Unknown error";
    throw new Error(`Breaking release review submit failed (${response.status}): ${desc}`);
  }
  if (!data || typeof data !== "object" || typeof data.status !== "string") {
    throw new Error(
      `Breaking release review endpoint returned an unexpected non-JSON response (${response.status})`
    );
  }

  return data;
}

async function main() {
  const productName = (process.env.PRODUCT_NAME || "").trim();
  const repo = (process.env.GITHUB_REPOSITORY || "").trim();
  const dryRun = process.env.DRY_RUN === "true";
  const reviewUrl = (process.env.BREAKING_REVIEW_URL || "").trim();
  const reviewToken = (process.env.BREAKING_REVIEW_TOKEN || "").trim();

  if (!productName) {
    throw new Error("PRODUCT_NAME is required");
  }

  if (dryRun) {
    console.log(`Skipped ${productName}: dry_run is true.`);
    appendSummary(`Skipped Slack review draft for **${productName}** (\`dry_run\` enabled).`);
    return;
  }

  const loaded = loadPublishedRelease(process.env);
  if (loaded.skippedReason) {
    console.log(`Skipped ${productName}: ${loaded.skippedReason}.`);
    appendSummary(`Skipped Slack review draft for **${productName}** (${loaded.skippedReason}).`);
    return;
  }

  const { release } = loaded;
  const tag = String(release.tag_name || "").trim();
  const releaseUrl = String(release.html_url || "").trim();
  const releaseBody = String(release.body || "");

  if (!tag) {
    throw new Error("Release is missing tag_name");
  }
  if (!releaseUrl) {
    throw new Error("Release is missing html_url");
  }

  if (release.draft) {
    console.log(`Skipped ${productName} ${tag}: draft release.`);
    appendSummary(`Skipped Slack review draft for **${productName} ${tag}** (draft release).`);
    return;
  }

  if (release.prerelease) {
    console.log(`Skipped ${productName} ${tag}: pre-release.`);
    appendSummary(`Skipped Slack review draft for **${productName} ${tag}** (pre-release).`);
    return;
  }

  const breakingText = extractBreakingChanges(releaseBody);
  if (!breakingText) {
    console.log(`Skipped ${productName} ${tag}: no ## Breaking Changes section.`);
    appendSummary(
      `Skipped Slack review draft for **${productName} ${tag}** (no \`## Breaking Changes\` section).`
    );
    return;
  }

  const result = await submitReviewDraft({
    reviewUrl,
    reviewToken,
    repo,
    productName,
    tag,
    releaseUrl,
    breakingText,
  });

  const status = result.status;
  const draftId = result.draftId || `${repo}#${tag}`;
  console.log(
    `Breaking release draft for ${productName} ${tag} submitted to Slack review (status=${status}, draftId=${draftId}).`
  );
  appendSummary(
    `Submitted breaking release draft for **${productName} ${tag}** to Slack review (\`${status}\`, draft \`${draftId}\`).`
  );
}

main().catch((err) => {
  console.error(err?.message || String(err));
  process.exit(1);
});
