import tsparser from "@typescript-eslint/parser";
import { defineConfig } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";
import { DEFAULT_BRANDS } from "eslint-plugin-obsidianmd/dist/lib/rules/ui/brands.js";

export default defineConfig([
	...obsidianmd.configs.recommended,
	{
		files: ["**/*.ts"],
		languageOptions: {
			parser: tsparser,
			parserOptions: { project: "./tsconfig.json" },
			globals: {
				navigator: "readonly",
				console: "readonly",
				setTimeout: "readonly",
				clearTimeout: "readonly",
				window: "readonly",
				DOMParser: "readonly",
				PromiseSettledResult: "readonly",
			},
		},
		rules: {
			"obsidianmd/ui/sentence-case": ["error", { brands: [...DEFAULT_BRANDS, "LinkedIn"] }],
		},
	},
]);
