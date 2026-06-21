// Unified file entry model for the view system
export type FileEntry = {
	id: string;
	name: string;
	kind: 'file' | 'folder';
	sizeBytes?: number;
	ext?: string;
	modifiedAt?: Date | string;
	thumbUrl?: string; // for gallery thumbnails
	meta?: string; // for list subtitles
	icon?: string; // custom icon path
};
