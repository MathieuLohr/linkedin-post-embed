# LinkedIn Post Embed

An Obsidian plugin that saves public LinkedIn posts as notes (author, text, image, date and source link) and embeds them when you paste a post URL. It is the LinkedIn companion to [X/Twitter Post Embed](https://github.com/MathieuLohr/x-twitter-post-embed) and saves posts the same way.

## Features

- **Save as note**: save a post as its own markdown file with `author`, `author_url`, `post_url`, `saved_at` and `post_date` frontmatter
- **Auto-embed on paste**: paste a LinkedIn post URL and it is replaced with the formatted post
- **Multiple formats**: blockquote, callout, or plain text
- **Author pages**: a per-author page collects every saved post from that author by transclusion; the author name in each note and embed links to it
- **Parse existing links**: a command converts bare LinkedIn post URLs already in a note
- **No account or API key**: works with any post that is visible without logging in

Supported URLs:

- `https://lnkd.in/…` short links
- `https://www.linkedin.com/posts/…` (including country subdomains such as `be.linkedin.com`)
- `https://www.linkedin.com/feed/update/urn:li:activity:…`, `urn:li:share:…` and `urn:li:ugcPost:…`

## Installation

### Manual installation

1. Build with `npm install` and `npm run build`, or download `main.js`, `manifest.json` and `styles.css` from a release
2. Create a folder `linkedin-post-embed` in your vault's `.obsidian/plugins/` directory
3. Copy the three files into that folder
4. Enable the plugin in Settings > Community plugins

## Usage

**Save a post as a note** using the command palette (`Cmd/Ctrl+P`) > "Save LinkedIn post", or click the LinkedIn icon in the ribbon.

**Paste a post URL** into any note. The plugin replaces the URL with the formatted post text.

**Parse existing links** via the command palette > "Parse unparsed LinkedIn links in current note".

## Settings

| Setting | Description | Default |
|---------|-------------|---------|
| Posts folder | Where saved post notes are stored | `LinkedIn` |
| Per-author subfolders | Save notes into `<Posts folder>/<profile name>/` | Off |
| Enable author pages | Create per-author aggregation pages | On |
| Author pages folder | Where author pages are stored | `LinkedIn/Authors` |
| Author page order | Newest or oldest first | Newest first |
| Copy wiki link to clipboard | Copy a link to the saved note | On |
| Open note after saving | Open the saved note | Off |
| Auto-embed pasted LinkedIn links | Replace pasted URLs with the post | On |
| Save pasted posts as notes | Also save a note when pasting | Off |
| Paste embed format | Blockquote, callout, or plain | Blockquote |
| Include date and time | Show the post date and time in embeds | Off |
| Place metadata at top | Author and source above the text | Off |
| Horizontal rule separators | `---` above and/or below embeds | None |

## Limitations

- Only posts visible without logging in can be fetched. Posts restricted to connections fail with "Not a public LinkedIn post".
- Mentions of people and companies are saved as plain text, not links.
- `#hashtags` in a post become Obsidian tags.
- Reposts, comments, videos and document carousels are not captured. The post's image is embedded from LinkedIn's servers, not downloaded.
- LinkedIn may rate-limit many requests in a row. The plugin then shows a notice and leaves the link unchanged.

## Network usage

The plugin requests the public post page from LinkedIn and reads the schema.org `SocialMediaPosting` data embedded in it. Only the post URL is sent; no cookies, login or personal data.

| Service | Domain | Purpose |
|---------|--------|---------|
| LinkedIn | `www.linkedin.com`, `lnkd.in` | The public post page (author, text, date, image) |
| LinkedIn media | `media.licdn.com` | Images embedded in saved notes, loaded by Obsidian when the note is shown |

The stored `post_url` is always the canonical post URL, never the share link with its tracking parameters.

## Privacy & permissions

- **Vault files**: creates notes under your **Posts folder** and **Author pages folder**, and edits the note you paste into or run the parse command on.
- **Clipboard read**: only when you click "Paste from clipboard" in the URL modal.
- **Clipboard write**: only when "Copy wiki link to clipboard" is on, after you save a post (writes a wiki link, nothing else).
- **Network**: see "Network usage" above. No telemetry, no analytics.

## Development

```bash
npm install
npm test        # parser tests (Node 22.18+)
npm run build   # type-check and bundle main.js
```

## License

[MIT](LICENSE)
