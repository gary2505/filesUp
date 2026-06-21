const fs = require('fs');
const path = require('path');

const files = [
    "src/lib/P2/FolderTreePanel.svelte",
    "src/lib/P3/FolderTreePanel.svelte",
    "src/lib/P3/Preview/P3PreviewEnhanced.svelte",
    "src/lib/P2/store/tree.store.ts",
    "src/lib/P2/store/tree.order.ts",
    "src/lib/P3/parts/folderTreePanelClipboard.ts",
    "src/lib/P2/parts/folderTreePanelClipboard.ts",
    "src/lib/P2/controls/NewViewControl.svelte",
    "src/lib/P2/folderTree/thumbnail/thumbnail.service.ts"
];

const results = [];

for (const file of files) {
    try {
        const fullPath = path.join(process.cwd(), file);
        let content = fs.readFileSync(fullPath, 'utf-8');
        const lines = content.split('\n');
        let commentedCount = 0;

        const modified = lines.map(line => {
            // Skip if already commented
            if (line.trimStart().startsWith('//')) {
                return line;
            }
            
            // Match llog( with non-P23 scope
            // Pattern: llog('P2-*, 'P3-*, 'P2_*, 'P3_*, 'Paste, etc. but NOT 'P23
            const match = line.match(/(\s+)llog\(['"]([^'"]+)['"]/);
            if (match) {
                const scope = match[2];
                // Include everything except P23* scopes
                if (!scope.startsWith('P23') && !scope.includes('P23')) {
                    commentedCount++;
                    return line.replace(/(\s+)llog\(/, '$1// llog(');
                }
            }
            return line;
        }).join('\n');

        fs.writeFileSync(fullPath, modified, 'utf-8');
        
        results.push({
            file,
            commented_count: commentedCount,
            errors: []
        });
    } catch (error) {
        results.push({
            file,
            commented_count: 0,
            errors: [error.message]
        });
    }
}

console.log(JSON.stringify(results, null, 2));
