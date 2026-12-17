import { createServer } from "node:http";

export function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  response.end(body);
}

export async function startMockOpenAI(respond) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const bodyText = Buffer.concat(chunks).toString("utf8");
    let body = null;
    if (bodyText) {
      try {
        body = JSON.parse(bodyText);
      } catch {
        body = bodyText;
      }
    }
    const record = {
      method: request.method,
      url: request.url,
      headers: request.headers,
      body
    };
    requests.push(record);

    if (respond) {
      respond({ request: record, response });
      return;
    }

    if (record.method === "GET" && record.url.endsWith("/models")) {
      sendJson(response, 200, {
        object: "list",
        data: [
          { id: "mock-model", object: "model" },
          { id: "mock-model-2", object: "model" }
        ]
      });
      return;
    }

    sendJson(response, 200, {
      id: "chatcmpl-test",
      object: "chat.completion",
      model: body?.model || "mock-model",
      choices: [{
        index: 0,
        message: { role: "assistant", content: "OK" },
        finish_reason: "stop"
      }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();

  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    async close() {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  };
}
