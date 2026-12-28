package com.example.cypressmobile;

import android.app.Activity;
import android.os.Bundle;
import android.graphics.Color;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.content.Context;
import android.text.InputType;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** Small, local-only native demo; credentials are deliberately hard-coded test data. */
public class MainActivity extends Activity {
    private static final int INK = Color.rgb(27, 38, 57);
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private LinearLayout screen() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(dp(28), dp(48), dp(28), dp(24));
        layout.setGravity(Gravity.TOP);
        layout.setBackgroundColor(Color.rgb(247,249,252));
        scroll.addView(layout);
        setContentView(scroll);
        return layout;
    }
    private TextView label(String text, int size, int color) {
        TextView view = new TextView(this);
        view.setText(text); view.setTextSize(size); view.setTextColor(color);
        view.setPadding(0, dp(8), 0, dp(8));
        return view;
    }
    private EditText field(String hint, String id, int inputType) {
        EditText view = new EditText(this);
        view.setHint(hint); view.setContentDescription(id);
        view.setSingleLine(true); view.setInputType(inputType);
        view.setTextColor(INK); view.setMinHeight(dp(56));
        return view;
    }
    @Override public void onCreate(Bundle state) { super.onCreate(state); showLogin(); }
    private void showLogin() {
        LinearLayout layout = screen();
        layout.addView(label("Mobile Bridge", 28, INK));
        layout.addView(label("Sign in to the local Android demo", 16, INK));
        EditText email = field("Email", "email", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        EditText password = field("Password", "password", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        layout.addView(email); layout.addView(password);
        Button login = new Button(this);
        login.setText("Sign in"); login.setContentDescription("login-button");
        layout.addView(login);
        TextView error = label("Invalid credentials", 16, Color.rgb(173,32,49));
        error.setContentDescription("error-message"); error.setVisibility(View.GONE);
        layout.addView(error);
        login.setOnClickListener(v -> {
            ((InputMethodManager)getSystemService(Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(v.getWindowToken(),0);
            if ("test@example.com".equals(email.getText().toString()) && "demo123".equals(password.getText().toString())) {
                showWelcome();
            } else {
                error.setVisibility(View.VISIBLE);
            }
        });
    }
    private void showWelcome() {
        LinearLayout layout = screen();
        TextView welcome = label("Welcome!", 30, INK);
        welcome.setContentDescription("welcome-message");
        layout.addView(welcome);
        layout.addView(label("Successfully signed in.", 16, INK));
        Button back = new Button(this);
        back.setText("Back to login"); back.setContentDescription("back-to-login");
        back.setOnClickListener(v -> showLogin());
        layout.addView(back);
    }
}
