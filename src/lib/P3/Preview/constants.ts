// src/lib/P3/constants.ts
export const SIZE_LIMITS = {
	text: 5 * 1024 * 1024, // 5 MB
	image: 50 * 1024 * 1024, // 50 MB
	video: 200 * 1024 * 1024, // 200 MB
	audio: 200 * 1024 * 1024,
	pdf: 50 * 1024 * 1024,
	docx: 20 * 1024 * 1024, // 20 MB
	office: 20 * 1024 * 1024, // 20 MB
	unknown: 5 * 1024 * 1024 // Default to text limit
};
