// Prints its argv as one JSON line, then JSON progress lines.
console.log(JSON.stringify({ type: 'argv', args: process.argv.slice(2) }));
console.log('not json');
console.log(JSON.stringify({ type: 'progress', percent: 50 }));
console.error('to stderr');
process.exit(Number(process.env.EXIT_CODE || 0));
