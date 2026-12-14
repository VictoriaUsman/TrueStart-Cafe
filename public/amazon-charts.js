// Chart definitions ported from apps-script/Dashboard.html.
window.renderAmazonCharts = function(root, report) {
    const chartData = report.chart;

    new window.Chart(root.getElementById('trendChart'), {
      type: 'line',
      data: {
        labels: chartData.labels,
        datasets: [
          {
            label: 'Combined',
            data: chartData.combinedTotalSales,
            borderColor: '#1e3a5f',
            backgroundColor: 'rgba(30,58,95,0.10)',
            borderWidth: 2.5,
            tension: 0.3,
            fill: true,
            pointRadius: 3,
          },
          {
            label: 'SC',
            data: chartData.scTotalSales,
            borderColor: '#059669',
            backgroundColor: 'transparent',
            borderWidth: 2,
            borderDash: [5, 4],
            tension: 0.3,
            pointRadius: 2,
          },
          {
            label: 'VC',
            data: chartData.vcTotalSales,
            borderColor: '#d97706',
            backgroundColor: 'transparent',
            borderWidth: 2,
            borderDash: [5, 4],
            tension: 0.3,
            pointRadius: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'bottom', labels: { usePointStyle: true, padding: 16 } },
          tooltip: {
            callbacks: {
              label: ctx => {
                if (ctx.parsed.y == null) return ctx.dataset.label + ': —';
                return ctx.dataset.label + ': £' + Math.round(ctx.parsed.y).toLocaleString();
              },
            },
          },
        },
        scales: {
          y: {
            beginAtZero: true,
            ticks: { callback: v => '£' + v.toLocaleString() },
          },
        },
      },
    });

    // ---- Total Sales — Cumulative YoY (Combined) ----
    const yoy = report.yoy;

    // Inline plugin: periodic % callouts along the cumulative line (like the ops tool).
    const yoyCalloutLabels = {
      id: 'yoyCalloutLabels',
      afterDatasetsDraw(chart) {
        const dsIndex = chart.data.datasets.findIndex(d => d.yAxisID === 'yPct');
        if (dsIndex < 0) return;
        const meta = chart.getDatasetMeta(dsIndex);
        const data = chart.data.datasets[dsIndex].data;
        // last populated index
        let lastIdx = -1;
        for (let i = 0; i < data.length; i++) if (data[i] != null) lastIdx = i;
        if (lastIdx < 0) return;
        const step = Math.max(7, Math.round((lastIdx + 1) / 13));
        const ctx = chart.ctx;
        ctx.save();
        ctx.font = '10px -apple-system, Segoe UI, Roboto, sans-serif';
        ctx.fillStyle = '#2f7d43';
        ctx.textAlign = 'center';
        for (let i = 0; i <= lastIdx; i++) {
          if (data[i] == null) continue;
          if (i % step !== 0 && i !== lastIdx) continue;
          const pt = meta.data[i];
          if (!pt) continue;
          ctx.fillText((data[i] * 100).toFixed(2) + '%', pt.x, pt.y - 6);
        }
        ctx.restore();
      },
    };

    new window.Chart(root.getElementById('yoyChart'), {
      type: 'line',
      data: {
        labels: yoy.dayLabels,
        datasets: [
          {
            label: String(yoy.currYear),
            data: yoy.currDaily,
            yAxisID: 'y',
            order: 1,
            borderColor: '#e07a5f',
            backgroundColor: 'rgba(224,122,95,0.28)',
            borderWidth: 1.5,
            tension: 0.2,
            pointRadius: 0,
            fill: 'origin',
            spanGaps: false,
          },
          {
            label: String(yoy.priorYear),
            data: yoy.priorDaily,
            yAxisID: 'y',
            order: 0,
            borderColor: '#8ea2c6',
            backgroundColor: 'rgba(142,162,198,0.32)',
            borderWidth: 1.5,
            tension: 0.2,
            pointRadius: 0,
            fill: 'origin',
            spanGaps: false,
          },
          {
            label: yoy.currYear + ' Cumulative YoY %',
            data: yoy.cumPctDiff,
            yAxisID: 'yPct',
            order: 2,
            borderColor: '#3f7d43',
            backgroundColor: 'rgba(63,125,67,0.10)',
            borderWidth: 2.5,
            tension: 0.2,
            pointRadius: 0,
            fill: 'end',
            spanGaps: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'bottom', labels: { usePointStyle: true, padding: 16 } },
          tooltip: {
            callbacks: {
              label: ctx => {
                if (ctx.parsed.y == null) return ctx.dataset.label + ': —';
                if (ctx.dataset.yAxisID === 'yPct') {
                  return ctx.dataset.label + ': ' + (ctx.parsed.y * 100).toFixed(2) + '%';
                }
                return ctx.dataset.label + ': £' + Math.round(ctx.parsed.y).toLocaleString();
              },
            },
          },
        },
        scales: {
          x: {
            ticks: { autoSkip: true, maxTicksLimit: 13, maxRotation: 0, minRotation: 0 },
            grid: { display: false },
          },
          y: {
            position: 'left',
            beginAtZero: true,
            title: { display: true, text: 'Daily sales (£)' },
            ticks: { callback: v => '£' + v.toLocaleString() },
          },
          yPct: {
            position: 'right',
            title: { display: true, text: 'Cumulative YoY %' },
            grid: { drawOnChartArea: false },
            ticks: { callback: v => (v * 100).toFixed(0) + '%' },
          },
        },
      },
      plugins: [yoyCalloutLabels],
    });

};
