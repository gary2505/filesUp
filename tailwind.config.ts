import forms from '@tailwindcss/forms';
import typography from '@tailwindcss/typography';
import type { Config } from 'tailwindcss';
import daisyui from 'daisyui';

export default {
	content: ['./src/**/*.{html,js,svelte,ts}'],

	theme: {
		extend: {}
	},

	plugins: [
		typography,
		forms({
			strategy: 'class' // Only apply forms styles to elements with .form-* classes
		}),
		daisyui
	],

	daisyui: {
		themes: [
			'light',
			'dark',
			'aqua',
			'bumblebee',
			'coffee',
			'cupcake',
			'halloween',
			'garden',
			'luxury',
			'night',
			'synthwave',
			'valentine',
			'winter'
		]
	}
} as Config;
