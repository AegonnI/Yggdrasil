export function markdown(text: string): string {
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const formatInline = (s: string) => escape(s).replace(/\[([^\]]+)\]\(person:([a-zA-Z0-9_-]+)\)/g, '<button type="button" class="person-link" data-person="$2">$1</button>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>');
  const inline = (line: string) => line.split(/(!\[\[[^\]\n]+\]\])/g).map((part, index) =>
    index % 2 ? '<span data-embed="' + escape(part.slice(3, -2)) + '"></span>' : formatInline(part)).join('');
  let code = false;
  const result = text.split('\n').map(line => {
    if (line.startsWith('```')) { code = !code; return code ? '<pre><code>' : '</code></pre>'; }
    if (code) return escape(line) + '\n';
    if (line.trim() === '---') return '<hr>';
    const h = /^(#{1,6})\s+(.*)$/.exec(line); if (h) return `<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`;
    if (/^[-*] /.test(line)) return '<div class="md-list">• ' + inline(line.slice(2)) + '</div>';
    if (/^\d+\. /.test(line)) return '<div class="md-list">' + inline(line) + '</div>';
    if (line.startsWith('> ')) return '<blockquote>' + inline(line.slice(2)) + '</blockquote>';
    return line ? '<p>' + inline(line) + '</p>' : '<br>';
  }).join('');
  return result + (code ? '</code></pre>' : '');
}
