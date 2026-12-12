package com.onebitmonochrome.blacksbbox.testagent;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.json.JSONObject;
import fi.iki.elonen.NanoHTTPD;

/** Mature HTTP implementation; loopback only, bearer required, no browser CORS. */
final class TestServer extends NanoHTTPD {
    TestServer() {
        super("127.0.0.1", 7801);
        setAsyncRunner(new DefaultAsyncRunner() {
            @Override public synchronized void exec(ClientHandler client) {
                if (getRunning().size() >= 4) { client.close(); return; }
                super.exec(client);
            }
        });
    }
    @Override public Response serve(IHTTPSession session) {
        JSONObject result;
        Response.Status status = Response.Status.OK;
        try {
            Map<String, String> headers = session.getHeaders();
            String auth = headers.get("authorization");
            String token = auth != null && auth.startsWith("Bearer ") ? auth.substring(7) : null;
            if (headers.containsKey("origin") || !TestRuntime.authorized(token)) {
                result = TestRuntime.failure("E_AUTH", "Authorized local test request required");
                status = Response.Status.UNAUTHORIZED;
            } else {
                JSONObject args = new JSONObject();
                Method method = session.getMethod();
                if (method == Method.POST) {
                    if (headers.containsKey("transfer-encoding") || !headers.containsKey("content-length")) throw new IllegalArgumentException("Fixed content length required");
                    int length = Integer.parseInt(headers.get("content-length"));
                    if (length < 0 || length > 65536) throw new IllegalArgumentException("Request too large");
                    String type = headers.get("content-type");
                    if (type == null || !type.toLowerCase(java.util.Locale.ROOT).startsWith("application/json")) throw new IllegalArgumentException("JSON body required");
                    byte[] data = new byte[length];
                    int offset = 0;
                    while (offset < length) {
                        int read = session.getInputStream().read(data, offset, length - offset);
                        if (read < 0) throw new IllegalArgumentException("Incomplete request body");
                        offset += read;
                    }
                    args = new JSONObject(new String(data, StandardCharsets.UTF_8));
                } else if (method == Method.GET) {
                    for (Map.Entry<String, String> entry : session.getParms().entrySet()) args.put(entry.getKey(), entry.getValue());
                } else throw new IllegalArgumentException("Only GET and POST are supported");
                result = TestRuntime.route(method.name(), session.getUri(), args, token);
                if (!result.optBoolean("ok")) status = Response.Status.BAD_REQUEST;
            }
        } catch (Exception error) {
            result = TestRuntime.failure("E_BAD_REQUEST", error.getMessage());
            status = Response.Status.BAD_REQUEST;
        }
        Response response = newFixedLengthResponse(status, "application/json; charset=utf-8", result.toString());
        response.addHeader("Cache-Control", "no-store");
        response.addHeader("X-Content-Type-Options", "nosniff");
        response.addHeader("Connection", "close");
        return response;
    }
}
