// SVG icon paths for file types
// Used by FileViewPanel.svelte and NavigableFileViewPanel.svelte

export const SVG_ICON_PATHS: Record<string, string> = {
	// Folder icon
	folder:
		'M10 4H4c-1.11 0-2 .89-2 2v12c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V8c0-1.11-.89-2-2-2h-8l-2-2z',

	// File icon (generic)
	file: 'M14,2H6A2,2 0 0,0 4,4V20A2,2 0 0,0 6,22H18A2,2 0 0,0 20,20V8L14,2M18,20H6V4H13V9H18V20Z',

	// Image files
	image:
		'M8.5,13.5L11,16.5L14.5,12L19,18H5M21,19V5C21,3.89 20.1,3 19,3H5A2,2 0 0,0 3,5V19A2,2 0 0,0 5,21H19A2,2 0 0,0 21,19M19,5V19H5V5H19Z',

	// Video files
	video:
		'M17,10.5V7A1,1 0 0,0 16,6H4A1,1 0 0,0 3,7V17A1,1 0 0,0 4,18H16A1,1 0 0,0 17,17V13.5L21,17.5V6.5L17,10.5Z',

	// Audio files
	audio:
		'M14,3V5H17.59L7.76,14.83C7.35,15.24 7.35,15.89 7.76,16.3C8.17,16.71 8.82,16.71 9.23,16.3L19.06,6.47V10H21V3H14M7.5,18A2.5,2.5 0 0,1 5,15.5A2.5,2.5 0 0,1 7.5,13A2.5,2.5 0 0,1 10,15.5A2.5,2.5 0 0,1 7.5,18M5.5,15.5A2,2 0 0,0 7.5,17.5A2,2 0 0,0 9.5,15.5A2,2 0 0,0 7.5,13.5A2,2 0 0,0 5.5,15.5Z',

	// PDF files
	pdf: 'M14,2H6A2,2 0 0,0 4,4V20A2,2 0 0,0 6,22H18A2,2 0 0,0 20,20V8L14,2M18,20H6V4H13V9H18V20M7,13H9V17H7V13M10,13H12V17H10V13M13,13H15V17H13V13Z',

	// Archive files
	archive:
		'M14,2H6A2,2 0 0,0 4,4V20A2,2 0 0,0 6,22H18A2,2 0 0,0 20,20V8L14,2M18,20H6V4H13V9H18V20M7,13H9V17H7V13M10,13H12V17H10V13M13,13H15V17H13V13Z',

	// Code files
	code: 'M14,2H6A2,2 0 0,0 4,4V20A2,2 0 0,0 6,22H18A2,2 0 0,0 20,20V8L14,2M18,20H6V4H13V9H18V20M7,13H9V17H7V13M10,13H12V17H10V13M13,13H15V17H13V13Z',

	// Executable files
	executable:
		'M14,2H6A2,2 0 0,0 4,4V20A2,2 0 0,0 6,22H18A2,2 0 0,0 20,20V8L14,2M18,20H6V4H13V9H18V20M7,13H9V17H7V13M10,13H12V17H10V13M13,13H15V17H13V13Z'
};

/**
 * Get SVG path for file type
 */
export function getSVGIconPath(file: { is_directory?: boolean; ext?: string }): string {
	if (file.is_directory) {
		return SVG_ICON_PATHS.folder;
	}

	const ext = file.ext?.toLowerCase() || '';

	// Map extensions to SVG paths
	if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'tiff', 'heic'].includes(ext)) {
		return SVG_ICON_PATHS.image;
	}
	if (['mp4', 'avi', 'mov', 'mkv', 'webm', 'flv', 'wmv', 'm4v'].includes(ext)) {
		return SVG_ICON_PATHS.video;
	}
	if (['mp3', 'wav', 'flac', 'aac', 'ogg', 'wma', 'm4a'].includes(ext)) {
		return SVG_ICON_PATHS.audio;
	}
	if (['pdf'].includes(ext)) {
		return SVG_ICON_PATHS.pdf;
	}
	if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'].includes(ext)) {
		return SVG_ICON_PATHS.archive;
	}
	if (
		[
			'js',
			'ts',
			'jsx',
			'tsx',
			'py',
			'java',
			'c',
			'cpp',
			'cs',
			'go',
			'rs',
			'php',
			'rb',
			'swift'
		].includes(ext)
	) {
		return SVG_ICON_PATHS.code;
	}
	if (['exe', 'msi', 'app', 'dmg', 'deb', 'rpm'].includes(ext)) {
		return SVG_ICON_PATHS.executable;
	}

	return SVG_ICON_PATHS.file;
}
