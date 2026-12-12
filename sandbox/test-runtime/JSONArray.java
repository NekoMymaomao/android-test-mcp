package org.json;

/** Minimal JSON array boundary used by TestRuntime and its regression assertions. */
public final class JSONArray {
    final java.util.List<Object> values = new java.util.ArrayList<>();
    public JSONArray() {}
    public JSONArray(Object array) {
        for (int i = 0; i < java.lang.reflect.Array.getLength(array); i++)
            put(java.lang.reflect.Array.get(array, i));
    }
    public JSONArray put(Object value) { values.add(value == null ? JSONObject.NULL : value); return this; }
    public int length() { return values.size(); }
    public Object get(int index) { return values.get(index); }
    public JSONObject getJSONObject(int index) { return (JSONObject) get(index); }
    @Override public String toString() { return Json.write(this); }
}
