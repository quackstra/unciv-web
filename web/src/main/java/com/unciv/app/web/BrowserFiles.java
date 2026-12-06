// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Quackstra. New file in the Unciv browser port; not part of upstream Unciv.
package com.unciv.app.web;

import org.teavm.jso.JSBody;
import org.teavm.jso.JSByRef;
import org.teavm.jso.JSFunctor;
import org.teavm.jso.JSObject;
import org.teavm.jso.typedarrays.Int8Array;

/** Browser download and file-picker glue for {@link WebSaverLoader}. */
public final class BrowserFiles {
    private BrowserFiles() {}

    @JSFunctor
    public interface Picked extends JSObject {
        void picked(String name, Int8Array bytes);
    }

    @JSFunctor
    public interface Failed extends JSObject {
        /** @param message null when the user cancelled the picker */
        void failed(String message);
    }

    @JSBody(params = {"name", "mime", "bytes"}, script =
        "var url = URL.createObjectURL(new Blob([bytes], {type: mime}));" +
        "var a = document.createElement('a');" +
        "a.href = url; a.download = name; a.style.display = 'none';" +
        "document.body.appendChild(a); a.click(); a.remove();" +
        "setTimeout(function () { URL.revokeObjectURL(url); }, 60000);")
    public static native void download(String name, String mime, @JSByRef byte[] bytes);

    /** Opens the browser file picker. Exactly one callback fires, unless the browser
     *  never reports a cancel (older engines without the input 'cancel' event). */
    @JSBody(params = {"onPicked", "onFailed"}, script =
        "var input = document.createElement('input');" +
        "input.type = 'file'; input.style.display = 'none';" +
        "var done = false;" +
        "function finish() { done = true; input.remove(); }" +
        "input.addEventListener('cancel', function () { if (done) return; finish(); onFailed(null); });" +
        "input.addEventListener('change', function () {" +
        "  if (done) return;" +
        "  var file = input.files && input.files[0];" +
        "  finish();" +
        "  if (!file) { onFailed(null); return; }" +
        "  file.arrayBuffer().then(function (buf) { onPicked(file.name, new Int8Array(buf)); }," +
        "    function (err) { onFailed(String(err && err.message || err)); });" +
        "});" +
        "document.body.appendChild(input);" +
        "input.click();")
    public static native void pickFile(Picked onPicked, Failed onFailed);
}
