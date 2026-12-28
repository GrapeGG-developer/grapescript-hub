package com.grapescript.gsp;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.InputFilter;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

/**
 * Настройки плагина GSP. Активацию делает только сам плагин —
 * хаб лишь читает статус через подписанный ContentProvider.
 */
public class MainActivity extends Activity {

    private static final int BG = 0xFF0B0912;
    private static final int CARD = 0xFF171029;
    private static final int TEXT = 0xFFF3F0FB;
    private static final int MUTED = 0xFFA79FC0;
    private static final int DIM = 0xFF7C7392;
    private static final int GRAPE = 0xFF8B5CF6;
    private static final int MINT = 0xFF38E8A6;
    private static final int AMBER = 0xFFFFB35C;

    private TextView statusText, metaText, logText, hintText;
    private EditText codeInput;
    private Button activateBtn, deactivateBtn;

    private int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        ControlService.start(getApplicationContext());
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(BG);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(22), dp(28), dp(22), dp(32));

        TextView title = new TextView(this);
        title.setText("GrapeScript GSP");
        title.setTextColor(TEXT);
        title.setTextSize(24);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        root.addView(title);

        TextView sub = new TextView(this);
        sub.setText("Плагин экосистемы: активация, конфиг и события продуктов");
        sub.setTextColor(MUTED);
        sub.setTextSize(13);
        sub.setPadding(0, dp(6), 0, dp(20));
        root.addView(sub);

        // ---- карточка статуса
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(18), dp(18), dp(18), dp(18));
        GradientDrawable cardBg = new GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                new int[]{0xFF1B1130, CARD});
        cardBg.setCornerRadius(dp(20));
        cardBg.setStroke(dp(1), 0xFF2E2247);
        card.setBackground(cardBg);

        statusText = new TextView(this);
        statusText.setTextSize(17);
        statusText.setTypeface(Typeface.DEFAULT_BOLD);
        card.addView(statusText);

        metaText = new TextView(this);
        metaText.setTextSize(12);
        metaText.setTextColor(DIM);
        metaText.setPadding(0, dp(8), 0, 0);
        metaText.setLineSpacing(dp(3), 1f);
        card.addView(metaText);
        root.addView(card);

        // ---- ввод кода
        TextView label = new TextView(this);
        label.setText("КОД АКТИВАЦИИ");
        label.setTextSize(10);
        label.setLetterSpacing(0.12f);
        label.setTextColor(DIM);
        label.setTypeface(Typeface.DEFAULT_BOLD);
        label.setPadding(dp(2), dp(22), 0, dp(8));
        root.addView(label);

        codeInput = new EditText(this);
        codeInput.setHint("GRAPE-2026");
        codeInput.setHintTextColor(0xFF574C75);
        codeInput.setTextColor(TEXT);
        codeInput.setTextSize(15);
        codeInput.setSingleLine(true);
        codeInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS);
        codeInput.setFilters(new InputFilter[]{new InputFilter.LengthFilter(14)});
        GradientDrawable inputBg = new GradientDrawable();
        inputBg.setColor(0xFF140E22);
        inputBg.setCornerRadius(dp(14));
        inputBg.setStroke(dp(1), 0xFF2E2247);
        codeInput.setBackground(inputBg);
        codeInput.setPadding(dp(14), dp(12), dp(14), dp(12));
        root.addView(codeInput);

        hintText = new TextView(this);
        hintText.setTextSize(11);
        hintText.setTextColor(DIM);
        hintText.setPadding(dp(2), dp(8), 0, 0);
        root.addView(hintText);

        activateBtn = new Button(this);
        activateBtn.setText("Активировать");
        activateBtn.setAllCaps(false);
        activateBtn.setTextColor(Color.WHITE);
        activateBtn.setTextSize(15);
        GradientDrawable btnBg = new GradientDrawable(
                GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{0xFF8B5CF6, 0xFFA855F7});
        btnBg.setCornerRadius(dp(14));
        activateBtn.setBackground(btnBg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(50));
        lp.topMargin = dp(16);
        activateBtn.setLayoutParams(lp);
        activateBtn.setOnClickListener(v -> doActivate());
        root.addView(activateBtn);

        deactivateBtn = new Button(this);
        deactivateBtn.setText("Деактивировать и очистить события");
        deactivateBtn.setAllCaps(false);
        deactivateBtn.setTextColor(MUTED);
        deactivateBtn.setTextSize(13);
        GradientDrawable ghost = new GradientDrawable();
        ghost.setColor(0xFF140E22);
        ghost.setCornerRadius(dp(14));
        ghost.setStroke(dp(1), 0xFF2E2247);
        deactivateBtn.setBackground(ghost);
        LinearLayout.LayoutParams lp2 = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(46));
        lp2.topMargin = dp(10);
        deactivateBtn.setLayoutParams(lp2);
        deactivateBtn.setOnClickListener(v -> {
            GspStore.deactivate(this);
            GspStore.clearEvents(this);
            codeInput.setText("");
            toast("Плагин деактивирован");
            refresh();
        });
        root.addView(deactivateBtn);

        // ---- журнал
        TextView logLabel = new TextView(this);
        logLabel.setText("ПОСЛЕДНИЕ СОБЫТИЯ");
        logLabel.setTextSize(10);
        logLabel.setLetterSpacing(0.12f);
        logLabel.setTextColor(DIM);
        logLabel.setTypeface(Typeface.DEFAULT_BOLD);
        logLabel.setPadding(dp(2), dp(26), 0, dp(8));
        root.addView(logLabel);

        logText = new TextView(this);
        logText.setTextSize(10.5f);
        logText.setTextColor(0xFF8A82A3);
        logText.setTypeface(Typeface.MONOSPACE);
        logText.setPadding(dp(14), dp(12), dp(14), dp(12));
        GradientDrawable logBg = new GradientDrawable();
        logBg.setColor(0xFF0F0A19);
        logBg.setCornerRadius(dp(14));
        logBg.setStroke(dp(1), 0xFF241B39);
        logText.setBackground(logBg);
        logText.setLineSpacing(dp(2), 1f);
        root.addView(logText);

        TextView foot = new TextView(this);
        foot.setText("Хаб GrapeScript не работает без активного GSP. "
                + "Провайдер плагина защищён разрешением signature: "
                + "его читают только приложения, подписанные ключом GrapeScript.");
        foot.setTextSize(11);
        foot.setTextColor(DIM);
        foot.setPadding(dp(2), dp(22), dp(2), 0);
        foot.setLineSpacing(dp(3), 1f);
        root.addView(foot);

        scroll.addView(root);
        setContentView(scroll);
        refresh();
    }

    @Override
    protected void onResume() {
        super.onResume();
        refresh();
    }

    private void doActivate() {
        String raw = codeInput.getText().toString();
        if (GspStore.activate(this, raw)) {
            toast("GSP активирован");
            codeInput.setText("");
            refresh();
        } else {
            toast("Неверный формат кода — нужен вида GRAPE-2026");
            hintText.setText("Формат: 4–6 символов, дефис, 4–6 символов. Демо-код: GRAPE-2026");
            hintText.setTextColor(AMBER);
        }
    }

    private void refresh() {
        boolean active = GspStore.isActivated(this);
        statusText.setText(active ? "● GSP активен" : "○ GSP не активирован");
        statusText.setTextColor(active ? MINT : AMBER);

        StringBuilder sb = new StringBuilder();
        sb.append("версия: ").append(GspStore.versionName(this))
                .append(" (").append(GspStore.versionCode(this)).append(")\n");
        if (active) {
            sb.append("код: ").append(GspStore.code(this)).append('\n');
            sb.append("активирован: ")
                    .append(android.text.format.DateFormat.format("dd.MM.yyyy HH:mm",
                            GspStore.activatedAt(this))).append('\n');
        }
        sb.append("событий в буфере: ").append(GspStore.eventCount(this)).append('\n');
        String dev = GspStore.deviceId(this);
        sb.append("устройство: ").append(dev.substring(0, 8)).append("…");
        metaText.setText(sb.toString());

        deactivateBtn.setEnabled(active);
        deactivateBtn.setAlpha(active ? 1f : 0.45f);
        activateBtn.setEnabled(!active);
        activateBtn.setAlpha(active ? 0.45f : 1f);
        codeInput.setEnabled(!active);

        String events = GspStore.readEvents(this).trim();
        if (events.isEmpty()) {
            logText.setText("пока пусто");
        } else {
            String[] lines = events.split("\n");
            List<String> tail = new ArrayList<>();
            for (int i = Math.max(0, lines.length - 6); i < lines.length; i++) tail.add(lines[i]);
            logText.setText(String.join("\n", tail));
        }
    }

    private void toast(String msg) {
        android.widget.Toast.makeText(this, msg, android.widget.Toast.LENGTH_SHORT).show();
    }
}
