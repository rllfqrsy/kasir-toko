const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const output = path.join(root, 'dist');
const files = ['index.html', 'manifest.json', 'receipt-print.html', 'sw.js'];
const directories = ['css', 'icons', 'js', 'sample', 'vendor'];

fs.mkdirSync(output, { recursive: true });
files.forEach(file => fs.copyFileSync(path.join(root, file), path.join(output, file)));
directories.forEach(directory => {
  fs.cpSync(path.join(root, directory), path.join(output, directory), { recursive: true });
});
console.log('Built static app in dist/.');
