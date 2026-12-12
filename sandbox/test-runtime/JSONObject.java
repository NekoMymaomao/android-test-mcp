package org.json;

import java.lang.reflect.Array;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Small, strict JSON subset for the isolated runtime harness; no Android logic. */
public final class JSONObject {
    public static final Object NULL = new Object() {
        @Override public String toString() { return "null"; }
    };
    final Map<String, Object> values = new LinkedHashMap<>();

    public JSONObject() {}
    public JSONObject(String source) {
        Object parsed = new Json(source).parse();
        if (!(parsed instanceof JSONObject)) throw new IllegalArgumentException("Expected JSON object");
        values.putAll(((JSONObject) parsed).values);
    }
    public JSONObject put(String key, Object value) {
        if (key == null) throw new IllegalArgumentException("Null key");
        if (value == null) values.remove(key); else values.put(key, value);
        return this;
    }
    public boolean has(String key) { return values.containsKey(key); }
    public Object get(String key) {
        if (!has(key)) throw new IllegalArgumentException("Missing key: " + key);
        return values.get(key);
    }
    public String getString(String key) { return (String) get(key); }
    public boolean getBoolean(String key) { return (Boolean) get(key); }
    public long getLong(String key) { return ((Number) get(key)).longValue(); }
    public JSONObject getJSONObject(String key) { return (JSONObject) get(key); }
    public JSONArray getJSONArray(String key) { return (JSONArray) get(key); }
    public boolean optBoolean(String key) { return Boolean.TRUE.equals(values.get(key)); }
    public int optInt(String key, int fallback) {
        Object value = values.get(key);
        return value instanceof Number ? ((Number) value).intValue() : fallback;
    }
    public String optString(String key) { return optString(key, ""); }
    public String optString(String key, String fallback) {
        Object value = values.get(key);
        return value == null || value == NULL ? fallback : String.valueOf(value);
    }
    @Override public String toString() { return Json.write(this); }
}

final class Json {
    private final String text;
    private int cursor;
    Json(String text) {
        if (text == null) throw new IllegalArgumentException("Null JSON input");
        this.text = text;
    }
    Object parse() {
        Object value = value();
        whitespace();
        if (cursor != text.length()) throw invalid();
        return value;
    }
    private IllegalArgumentException invalid() {
        return new IllegalArgumentException("Invalid JSON at " + cursor);
    }
    private void whitespace() {
        while (cursor < text.length() && " \t\r\n".indexOf(text.charAt(cursor)) >= 0) cursor++;
    }
    private boolean take(char character) {
        whitespace();
        if (cursor < text.length() && text.charAt(cursor) == character) { cursor++; return true; }
        return false;
    }
    private void need(char character) { if (!take(character)) throw invalid(); }
    private Object value() {
        whitespace();
        if (cursor == text.length()) throw invalid();
        char character = text.charAt(cursor);
        if (character == '"') return string();
        if (character == '{') {
            cursor++;
            JSONObject object = new JSONObject();
            if (take('}')) return object;
            do {
                whitespace();
                String key = string();
                need(':');
                object.put(key, value());
            } while (take(','));
            need('}');
            return object;
        }
        if (character == '[') {
            cursor++;
            JSONArray array = new JSONArray();
            if (take(']')) return array;
            do { array.put(value()); } while (take(','));
            need(']');
            return array;
        }
        for (String literal : new String[]{"true", "false", "null"}) {
            if (text.startsWith(literal, cursor)) {
                cursor += literal.length();
                return literal.equals("null") ? JSONObject.NULL : Boolean.valueOf(literal);
            }
        }
        int start = cursor;
        if (cursor < text.length() && text.charAt(cursor) == '-') cursor++;
        if (cursor == text.length() || !Character.isDigit(text.charAt(cursor))) throw invalid();
        if (text.charAt(cursor) == '0') cursor++;
        else while (cursor < text.length() && Character.isDigit(text.charAt(cursor))) cursor++;
        boolean decimal = false;
        if (cursor < text.length() && text.charAt(cursor) == '.') {
            decimal = true;
            cursor++;
            int digits = cursor;
            while (cursor < text.length() && Character.isDigit(text.charAt(cursor))) cursor++;
            if (digits == cursor) throw invalid();
        }
        if (cursor < text.length() && "eE".indexOf(text.charAt(cursor)) >= 0) {
            decimal = true;
            cursor++;
            if (cursor < text.length() && "+-".indexOf(text.charAt(cursor)) >= 0) cursor++;
            int digits = cursor;
            while (cursor < text.length() && Character.isDigit(text.charAt(cursor))) cursor++;
            if (digits == cursor) throw invalid();
        }
        String number = text.substring(start, cursor);
        if (decimal) return Double.valueOf(number);
        return Long.valueOf(number);
    }
    private String string() {
        if (cursor == text.length() || text.charAt(cursor++) != '"') throw invalid();
        StringBuilder output = new StringBuilder();
        while (cursor < text.length()) {
            char character = text.charAt(cursor++);
            if (character == '"') return output.toString();
            if (character < 32) throw invalid();
            if (character != '\\') { output.append(character); continue; }
            if (cursor == text.length()) throw invalid();
            char escaped = text.charAt(cursor++);
            switch (escaped) {
                case '"': case '\\': case '/': output.append(escaped); break;
                case 'b': output.append('\b'); break;
                case 'f': output.append('\f'); break;
                case 'n': output.append('\n'); break;
                case 'r': output.append('\r'); break;
                case 't': output.append('\t'); break;
                case 'u':
                    if (cursor + 4 > text.length()) throw invalid();
                    output.append((char) Integer.parseInt(text.substring(cursor, cursor + 4), 16));
                    cursor += 4;
                    break;
                default: throw invalid();
            }
        }
        throw invalid();
    }
    static String write(Object value) {
        if (value == null || value == JSONObject.NULL) return "null";
        if (value instanceof JSONObject) value = ((JSONObject) value).values;
        if (value instanceof JSONArray) value = ((JSONArray) value).values;
        if (value instanceof Map<?, ?>) {
            List<String> entries = new ArrayList<>();
            for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet())
                entries.add(write(String.valueOf(entry.getKey())) + ":" + write(entry.getValue()));
            return "{" + String.join(",", entries) + "}";
        }
        if (value instanceof Iterable<?>) {
            List<String> entries = new ArrayList<>();
            for (Object entry : (Iterable<?>) value) entries.add(write(entry));
            return "[" + String.join(",", entries) + "]";
        }
        if (value.getClass().isArray()) {
            List<String> entries = new ArrayList<>();
            for (int i = 0; i < Array.getLength(value); i++) entries.add(write(Array.get(value, i)));
            return "[" + String.join(",", entries) + "]";
        }
        if (value instanceof Boolean || value instanceof Number) return value.toString();
        if (!(value instanceof String)) throw new IllegalArgumentException("Unsupported JSON value: " + value.getClass());
        StringBuilder output = new StringBuilder("\"");
        for (char character : ((String) value).toCharArray()) {
            switch (character) {
                case '"': output.append("\\\""); break;
                case '\\': output.append("\\\\"); break;
                case '\n': output.append("\\n"); break;
                case '\r': output.append("\\r"); break;
                case '\t': output.append("\\t"); break;
                default:
                    if (character < 32) output.append(String.format("\\u%04x", (int) character));
                    else output.append(character);
            }
        }
        return output.append('"').toString();
    }
}
