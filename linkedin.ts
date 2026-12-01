// LinkedIn-specific parsing. Deliberately free of `obsidian` imports so it can be
// unit-tested in plain Node (see test/linkedin.test.ts).

export interface PostData {
	/** Canonical post URL (never the tracking-laden redirect URL). */
	url: string;
	author_name: string;
	/** Profile or company slug, e.g. "janedoe" from linkedin.com/in/janedoe. "" if unknown. */
	author_handle: string;
	author_url: string;
	text: string;
	/** ISO 8601 publish date, "" if unknown. */
	date: string;
	image_urls: string[];
}

/** lnkd.in short links, /posts/ pages and /feed/update/urn:li:… URLs. Not profile or company pages. */
const LINKEDIN_URL_RE =
	/https?:\/\/(?:lnkd\.in\/[\w/-]+|(?:[a-z]{1,3}\.)?linkedin\.com\/(?:posts\/[^\s)\]]+|feed\/update\/urn:li:(?:activity|share|ugcPost):\d+\/?))/g;

export function findLinkedInUrls(text: string): string[] {
	return text.match(LINKEDIN_URL_RE) ?? [];
}

type LdImage = string | { url?: string };
interface LdAuthor {
	name?: string;
	url?: string;
}
interface LdPosting {
	"@type"?: string;
	"@id"?: string;
	articleBody?: string;
	headline?: string;
	datePublished?: string;
	author?: LdAuthor | LdAuthor[];
	image?: LdImage | LdImage[];
}

/**
 * Extract a post from a public LinkedIn post page. LinkedIn embeds the full post as a
 * schema.org SocialMediaPosting JSON-LD block, even for logged-out visitors.
 */
export function parseLinkedInHtml(html: string, fetchedUrl: string): PostData {
	const posting = findPosting(html);
	if (!posting) {
		throw new Error("Not a public LinkedIn post (login wall or not a post)");
	}

	const author = Array.isArray(posting.author) ? posting.author[0] : posting.author;
	const { url: author_url, handle } = normalizeAuthorUrl(author?.url ?? "");
	const images = posting.image === undefined ? [] : ([] as LdImage[]).concat(posting.image);

	return {
		url: posting["@id"] || fetchedUrl.split(/[?#]/)[0],
		author_name: author?.name?.trim() || "Unknown author",
		author_handle: handle,
		author_url,
		text: (posting.articleBody ?? posting.headline ?? "").trim(),
		date: posting.datePublished ?? "",
		image_urls: images
			.map((img) => (typeof img === "string" ? img : img.url ?? ""))
			.filter(Boolean),
	};
}

function findPosting(html: string): LdPosting | null {
	const scriptRe = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g;
	let match: RegExpExecArray | null;
	while ((match = scriptRe.exec(html)) !== null) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(match[1]);
		} catch {
			continue;
		}
		for (const item of ([] as unknown[]).concat(parsed)) {
			if (item && (item as LdPosting)["@type"] === "SocialMediaPosting") {
				return item as LdPosting;
			}
		}
	}
	return null;
}

/** "https://be.linkedin.com/in/x?trk=…" → { url: "https://www.linkedin.com/in/x", handle: "x" } */
function normalizeAuthorUrl(raw: string): { url: string; handle: string } {
	const m = raw.match(/linkedin\.com\/(in|company|school|showcase)\/([^/?#]+)/);
	if (!m) return { url: raw, handle: "" };
	let handle = m[2];
	try {
		handle = decodeURIComponent(handle);
	} catch {
		// keep the raw slug if it is not valid percent-encoding
	}
	return { url: `https://www.linkedin.com/${m[1]}/${m[2]}`, handle };
}
