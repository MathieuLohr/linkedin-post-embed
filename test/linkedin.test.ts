import { test } from "node:test";
import assert from "node:assert/strict";
import { findLinkedInUrls, parseLinkedInHtml } from "../linkedin.ts";

// Synthetic fixtures shaped like a logged-out LinkedIn post page.

const POSTING = {
	"@context": "http://schema.org",
	"@type": "SocialMediaPosting",
	"@id": "https://www.linkedin.com/posts/janeexample_topic-activity-7000000000000000000-AbCd",
	datePublished: "2026-11-30T08:15:00.000Z",
	headline: "First paragraph of the post.",
	articleBody: "First paragraph of the post.\n\nSecond paragraph with #hashtag.",
	author: {
		"@type": "Person",
		name: "Jane Example",
		url: "https://be.linkedin.com/in/janeexample",
	},
	image: {
		"@type": "ImageObject",
		url: "https://media.licdn.com/dms/image/v2/abc/feedshare-shrink_800/0/123?e=1&v=beta&t=x",
	},
};

function page(...ldBlocks: unknown[]): string {
	const scripts = ldBlocks
		.map((ld) => `<script type="application/ld+json">${JSON.stringify(ld)}</script>`)
		.join("\n");
	return `<!DOCTYPE html><html><head><title>Post | Jane Example</title>${scripts}</head><body></body></html>`;
}

const FETCHED = "https://www.linkedin.com/posts/janeexample_topic-share-7000000000000000001-XyZw/?utm_source=share&rcm=SECRET";

test("parses author, text, date, image and canonical URL", () => {
	const post = parseLinkedInHtml(page({ "@type": "Organization", name: "LinkedIn" }, POSTING), FETCHED);
	assert.deepEqual(post, {
		url: POSTING["@id"],
		author_name: "Jane Example",
		author_handle: "janeexample",
		author_url: "https://www.linkedin.com/in/janeexample",
		text: "First paragraph of the post.\n\nSecond paragraph with #hashtag.",
		date: "2026-11-30T08:15:00.000Z",
		image_urls: [POSTING.image.url],
	});
});

test("falls back to the fetched URL without query when @id is missing", () => {
	const { "@id": _id, ...noId } = POSTING;
	const post = parseLinkedInHtml(page(noId), FETCHED);
	assert.equal(post.url, "https://www.linkedin.com/posts/janeexample_topic-share-7000000000000000001-XyZw/");
	assert.ok(!post.url.includes("rcm="));
});

test("falls back to headline when articleBody is missing", () => {
	const { articleBody: _body, ...noBody } = POSTING;
	assert.equal(parseLinkedInHtml(page(noBody), FETCHED).text, "First paragraph of the post.");
});

test("company author gives the company slug as handle", () => {
	const post = parseLinkedInHtml(
		page({ ...POSTING, author: { name: "Example Org", url: "https://www.linkedin.com/company/example-org?trk=x" } }),
		FETCHED
	);
	assert.equal(post.author_handle, "example-org");
	assert.equal(post.author_url, "https://www.linkedin.com/company/example-org");
});

test("percent-encoded profile slugs are decoded for the handle", () => {
	const post = parseLinkedInHtml(
		page({ ...POSTING, author: { name: "Jörg", url: "https://de.linkedin.com/in/j%C3%B6rg" } }),
		FETCHED
	);
	assert.equal(post.author_handle, "jörg");
	assert.equal(post.author_url, "https://www.linkedin.com/in/j%C3%B6rg");
});

test("image may be an array of objects or strings", () => {
	const post = parseLinkedInHtml(
		page({ ...POSTING, image: [{ url: "https://media.licdn.com/a" }, "https://media.licdn.com/b"] }),
		FETCHED
	);
	assert.deepEqual(post.image_urls, ["https://media.licdn.com/a", "https://media.licdn.com/b"]);
});

test("no image gives an empty list", () => {
	const { image: _img, ...noImage } = POSTING;
	assert.deepEqual(parseLinkedInHtml(page(noImage), FETCHED).image_urls, []);
});

test("throws on a login wall or a non-post page", () => {
	const authwall = "<html><head><title>Sign Up | LinkedIn</title></head><body>Join now</body></html>";
	assert.throws(() => parseLinkedInHtml(authwall, FETCHED), /Not a public LinkedIn post/);
	assert.throws(() => parseLinkedInHtml(page({ "@type": "Organization" }), FETCHED), /Not a public LinkedIn post/);
	assert.throws(
		() => parseLinkedInHtml('<script type="application/ld+json">{not json</script>', FETCHED),
		/Not a public LinkedIn post/
	);
});

test("finds every supported post URL form", () => {
	const urls = [
		"https://lnkd.in/p/e-egAbBn",
		"https://lnkd.in/eAbC123",
		"https://www.linkedin.com/posts/janeexample_topic-activity-7000000000000000000-AbCd",
		"https://www.linkedin.com/posts/janeexample_topic-share-7000000000000000001-XyZw/?utm_source=share",
		"https://be.linkedin.com/posts/janeexample_topic-activity-7000000000000000000-AbCd",
		"https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000000/",
		"https://www.linkedin.com/feed/update/urn:li:share:7000000000000000001",
		"https://www.linkedin.com/feed/update/urn:li:ugcPost:7000000000000000002/",
	];
	assert.deepEqual(findLinkedInUrls(`See ${urls.join(" and ")} here`), urls);
});

test("stops at the closing parenthesis of a markdown link", () => {
	const url = "https://www.linkedin.com/posts/janeexample_topic-activity-7000000000000000000-AbCd";
	assert.deepEqual(findLinkedInUrls(`([Source](${url}))`), [url]);
});

test("ignores profile, company and non-LinkedIn URLs", () => {
	const text = [
		"https://www.linkedin.com/in/janeexample",
		"https://www.linkedin.com/company/example-org",
		"https://www.linkedin.com/feed/",
		"https://x.com/jack/status/20",
		"https://notlinkedin.com/posts/x",
	].join(" ");
	assert.deepEqual(findLinkedInUrls(text), []);
});
