package io.github.youthdeveloping.youthtalk

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback

class MainActivity : ComponentActivity() {
    private lateinit var webView: WebView
    private val appUrl = "https://youthdeveloping.github.io/server-tools/chat.html"

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this)
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            loadsImagesAutomatically = true
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                return if (uri.scheme == "https" && uri.host == "youthdeveloping.github.io") {
                    false
                } else {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                    true
                }
            }
        }

        setContentView(webView)
        if (savedInstanceState == null) webView.loadUrl(appUrl)
        else webView.restoreState(savedInstanceState)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // Keep Android Back inside the authenticated YouthTalk screen.
                // WebView history may contain an earlier document load; navigating
                // to it can recreate the page and incorrectly show the login screen.
                webView.evaluateJavascript(
                    """(function(){
                        const visible = (id) => {
                            const el = document.getElementById(id);
                            return !!el && !el.classList.contains('hidden');
                        };
                        if (visible('settingsPopup')) { document.getElementById('closeSettings')?.click(); return 'handled'; }
                        if (visible('friendSearchOverlay')) { document.getElementById('closeFriendSearch')?.click(); return 'handled'; }
                        if (visible('globalSearch')) { document.getElementById('closeGlobalSearch')?.click(); return 'handled'; }
                        if (document.getElementById('layout')?.classList.contains('chat-open')) {
                            document.getElementById('back')?.click();
                            document.getElementById('groupBack')?.click();
                            return 'handled';
                        }
                        return 'exit';
                    })();"""
                ) { result ->
                    if (result == "\"exit\"") finish()
                }
            }
        })
    }

    override fun onSaveInstanceState(outState: Bundle) {
        webView.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }
}
