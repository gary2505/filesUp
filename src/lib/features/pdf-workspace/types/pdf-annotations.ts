export type PdfAnnotationKind = 'highlight' | 'box' | 'note' | 'stamp' | 'signature' | 'underline' | 'strikeout' | 'ink' | 'redaction';

export type PdfAnnotationTool = 'none' | PdfAnnotationKind;

export interface PdfAnnotationPoint {
	x: number;
	y: number;
}

export interface PdfAnnotation {
	id: string;
	kind: PdfAnnotationKind;
	pageNumber: number;
	x: number;
	y: number;
	width: number;
	height: number;
	color: string;
	text?: string;
	points?: PdfAnnotationPoint[];
	strokeWidth?: number;
}
