// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Quackstra. New file in the Unciv browser port; not part of upstream Unciv.
package com.unciv.app.web

import com.badlogic.gdx.Gdx
import com.unciv.logic.files.PlatformSaverLoader
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream

/**
 * "Save to custom location" becomes a browser download and "Load from custom location" opens
 * the browser file picker. This is how a save moves between browsers or to desktop Unciv.
 */
internal class WebSaverLoader : PlatformSaverLoader {

    override fun requestSaveLocation(
        suggestedLocation: String,
        mimeType: String,
        onLocationChosen: (stream: OutputStream, location: String) -> Unit,
        onError: (ex: Exception) -> Unit
    ) {
        val name = downloadName(suggestedLocation)
        // The caller writes and closes the stream; closing hands the bytes to the browser.
        val stream = object : ByteArrayOutputStream() {
            private var delivered = false
            override fun close() {
                super.close()
                if (delivered) return
                delivered = true
                BrowserFiles.download(name, "text/plain", toByteArray())
            }
        }
        onLocationChosen(stream, name)
    }

    override fun requestLoadLocation(
        onLocationChosen: (stream: InputStream, location: String) -> Unit,
        onError: (ex: Exception) -> Unit
    ) {
        // DOM callbacks have no Java thread context, so hand results to the render thread.
        BrowserFiles.pickFile(
            { name, bytes ->
                val data = bytes.copyToJavaArray() ?: ByteArray(0)
                Gdx.app.postRunnable { onLocationChosen(ByteArrayInputStream(data), name) }
            },
            { message ->
                val ex = if (message == null) PlatformSaverLoader.Cancelled() else Exception(message)
                Gdx.app.postRunnable { onError(ex) }
            }
        )
    }

    private fun downloadName(location: String): String {
        val base = location.substringAfterLast('/').substringAfterLast('\\').ifBlank { "Unciv save" }
        return if (base.contains('.')) base else "$base.unciv"
    }
}
