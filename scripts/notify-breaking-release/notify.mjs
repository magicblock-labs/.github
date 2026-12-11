import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { extractBreakingChanges, formatTelegramMessage } from "./parse-breaking.mjs";

function appendSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  appendFileSync(summaryPath, `${markdown}\n`);
}

function loadRelease(env = process.env) {
  const eventName = (env.EVENT_NAME || "").trim();
  const inputTag = (env.INPUT_TAG || "").trim();
  const eventPayload = env.GITHUB_EVENT_PATH
    ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"))
    : {};

  if (eventName === "release" && eventPayload.action && eventPayload.action !== "published") {
    return { skippedAction: String(eventPayload.action) };
  }

  if (
    eventName === "release" &&
    eventPayload.release &&
    (!inputTag || inputTag === eventPayload.release.tag_name)
  ) {
    return { release: eventPayload.release };
  }

  const tag = inputTag || eventPayload.release?.tag_name;
  if (!tag) {
    throw new Error("No release tag provided and event has no release payload.");
  }

  const repo = (env.GITHUB_REPOSITORY || "").trim();
  if (!repo) {
    throw new Error("GITHUB_REPOSITORY is required to look up a release by tag.");
  }

  const raw = execFileSync(
    "gh",
    ["api", `repos/${repo}/releases/tags/${encodeURIComponent(tag)}`],
    { encoding: "utf8" }
  );
  return { release: JSON.parse(raw) };
}

export async function submitReviewDraft({
  reviewUrl,
  reviewToken,
  repo,
  productName,
  tag,
  releaseUrl,
  breakingText,
  allowReopen = false,
  fetchImpl = fetch,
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

  const response = await fetchImpl(`${baseUrl}/api/drafts`, {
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
      allowReopen,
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
  const eventName = (process.env.EVENT_NAME || "").trim();
  const dryRun = process.env.DRY_RUN === "true";
  const reviewUrl = (process.env.BREAKING_REVIEW_URL || "").trim();
  const reviewToken = (process.env.BREAKING_REVIEW_TOKEN || "").trim();

  if (!productName) {
    throw new Error("PRODUCT_NAME is required");
  }

  const loaded = loadRelease(process.env);
  if (loaded.skippedAction) {
    console.log(`Skipped ${productName}: release action is "${loaded.skippedAction}", not "published".`);
    appendSummary(
      `Skipped Slack review draft for **${productName}** (release action \`${loaded.skippedAction}\`).`
    );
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

  if (dryRun) {
    const messageHtml = formatTelegramMessage({
      productName,
      tag,
      releaseUrl,
      breakingText,
    });
    console.log("Dry run enabled. Rendered Telegram HTML:\n");
    console.log(messageHtml);
    appendSummary(
      [
        `### Dry run: Breaking release message for ${productName} ${tag}`,
        "",
        "```html",
        messageHtml,
        "```",
      ].join("\n")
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
    allowReopen: eventName === "workflow_dispatch",
  });

  const status = result?.status || "submitted";
  const draftId = result?.draftId || `${repo}#${tag}`;
  console.log(
    `Breaking release draft for ${productName} ${tag} submitted to Slack review (status=${status}, draftId=${draftId}).`
  );
  appendSummary(
    `Submitted breaking release draft for **${productName} ${tag}** to Slack review (\`${status}\`, draft \`${draftId}\`).`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err?.message || String(err));
    process.exit(1);
  });
}
