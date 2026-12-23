import { Light as SyntaxHighlighter } from 'react-syntax-highlighter';
import javascript from 'react-syntax-highlighter/dist/esm/languages/hljs/javascript';
import { tomorrow, tomorrowNight as darkSyntaxStyle } from 'react-syntax-highlighter/dist/esm/styles/hljs';

SyntaxHighlighter.registerLanguage('javascript', javascript);

// The light style's own numbers, texts and comments are too faint to read (2.4:1, 3.7:1 and 3.1:1): the same hues, deeper.
const numberStyle = { color: 'color-mix(in srgb, var(--orange-11) 80%, var(--orange-12))' };
const lightSyntaxStyle = {
  ...tomorrow,
  'hljs-number': numberStyle,
  'hljs-literal': numberStyle,
  'hljs-built_in': numberStyle,
  'hljs-string': { color: 'color-mix(in srgb, var(--green-11) 80%, var(--green-12))' },
  'hljs-comment': { color: 'var(--gray-11)' },
};

/** The highlighted text of Json5Dialog: loaded only when one opens (the highlighter isn't small). */
export default function JsonHighlight({ text, darkMode }: { text: string, darkMode: boolean }) {
  return (
    <SyntaxHighlighter language="javascript" style={darkMode ? darkSyntaxStyle : lightSyntaxStyle} customStyle={{ background: 'none', padding: 0, overflow: 'visible' }} wrapLongLines>
      {text}
    </SyntaxHighlighter>
  );
}
