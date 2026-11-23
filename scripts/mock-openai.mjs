/**
 * Minimal OpenAI-compatible mock used to exercise the Mastra tool loop without
 * a provider key. First turn: call write_file. After the tool result: answer.
 *
 *   node scripts/mock-openai.mjs 43999
 */
import http from 'node:http';

const port = Number(process.argv[2] || 43999);
let counter = 0;

function frame(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function chunk(delta, finish = null) {
  counter += 1;
  return {
    id: 'chatcmpl-mock',
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: 'mock-model',
    choices: [{ index: 0, delta, finish_reason: finish }],
  };
}

const server = http.createServer((request, response) => {
  let body = '';
  request.on('data', (part) => {
    body += part;
  });
  request.on('end', () => {
    if (request.url?.endsWith('/models')) {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ object: 'list', data: [{ id: 'mock-model', object: 'model' }] }));
      return;
    }

    if (!request.url?.includes('/chat/completions')) {
      response.writeHead(404, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: `unknown route ${request.url}` } }));
      return;
    }

    let parsed = {};
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = {};
    }

    const hasToolResult = (parsed.messages ?? []).some(
      (message) =>
        message.role === 'tool' ||
        (Array.isArray(message.content) &&
          message.content.some((part) => String(part.type).includes('tool'))),
    );

    console.log(
      `[mock] request ${hasToolResult ? 'after-tool' : 'first'} messages=${parsed.messages?.length ?? 0} tools=${parsed.tools?.length ?? 0}`,
    );

    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    if (!hasToolResult) {
      response.write(
        frame(
          chunk({
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                index: 0,
                id: 'call_mock_1',
                type: 'function',
                function: {
                  name: 'write_file',
                  arguments: JSON.stringify({
                    path: 'from-model.txt',
                    content: 'hello from the Mastra tool loop\n',
                  }),
                },
              },
            ],
          }),
        ),
      );
      response.write(frame(chunk({}, 'tool_calls')));
      response.write('data: [DONE]\n\n');
      response.end();
      return;
    }

    response.write(frame(chunk({ role: 'assistant', content: 'Wrote `from-model.txt`.' })));
    response.write(frame(chunk({}, 'stop')));
    response.write('data: [DONE]\n\n');
    response.end();
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`mock OpenAI-compatible server on http://127.0.0.1:${port}/v1`);
});
