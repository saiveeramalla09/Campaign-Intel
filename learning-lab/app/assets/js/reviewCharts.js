import { probabilityOf } from "./ui.js?v=22";

/**
 * reviewCharts.js
 * Pure calculation helpers and Chart.js chart builders for the Review page.
 * Keeps one chart instance per canvas and destroys old charts before redrawing.
 */

const activeCharts = {
  priority: null,
  probability: null,
  cumulative: null,
  employee: null
};

function getChartConstructor() {
  return typeof window !== "undefined" ? window.Chart : null;
}

export function destroyChart(key) {
  if (activeCharts[key]) {
    activeCharts[key].destroy();
    activeCharts[key] = null;
  }
}

export function destroyAllReviewCharts() {
  destroyChart("priority");
  destroyChart("probability");
  destroyChart("cumulative");
  destroyChart("employee");
}

/**
 * Calculate Campaign Overview numbers:
 * - Remaining = Total Uploaded - Selected for Contact
 * - Expected Subscriptions = Sum of selected customers' predicted probabilities
 * - Expected Subscription Rate = (Expected Subscriptions / Selected for Contact) * 100
 */
export function calculateCampaignSummary(totalUploaded, shortlist) {
  const uploaded = Number(totalUploaded) > 0 ? Number(totalUploaded) : 0;
  const selectedRows = Array.isArray(shortlist) ? shortlist : [];
  const selectedCount = selectedRows.length;
  const remainingCount = Math.max(0, uploaded - selectedCount);

  let expectedSubscriptions = 0;
  for (let i = 0; i < selectedRows.length; i += 1) {
    expectedSubscriptions += probabilityOf(selectedRows[i]);
  }

  let expectedRate = 0;
  if (selectedCount > 0) {
    expectedRate = (expectedSubscriptions / selectedCount) * 100;
  }

  return {
    totalUploaded: uploaded,
    selectedForContact: selectedCount,
    remainingOutsideShortlist: remainingCount,
    expectedSubscriptions,
    expectedSubscriptionRate: expectedRate
  };
}

/**
 * Count how many customers fall into each priority band (P1, P2, P3, P4).
 * Uses the actual priority_band values returned by the backend.
 */
export function getPriorityCounts(customers) {
  const counts = { P1: 0, P2: 0, P3: 0, P4: 0 };
  const rows = Array.isArray(customers) ? customers : [];

  for (let i = 0; i < rows.length; i += 1) {
    const band = rows[i].priority_band;
    if (band === "P1" || band === "P2" || band === "P3" || band === "P4") {
      counts[band] += 1;
    }
  }

  const total = rows.length;
  const percentages = { P1: 0, P2: 0, P3: 0, P4: 0 };
  const bandNames = ["P1", "P2", "P3", "P4"];

  if (total > 0) {
    for (let i = 0; i < bandNames.length; i += 1) {
      const name = bandNames[i];
      percentages[name] = (counts[name] / total) * 100;
    }
  }

  return { total, counts, percentages };
}

/**
 * Group predicted probabilities (0% to 100%) into 9 non-overlapping bins.
 * Every customer is placed into exactly one bin, including boundaries and 100%.
 */
export function calculateProbabilityDistribution(customers) {
  const labels = [
    "0–5%",
    "5–10%",
    "10–15%",
    "15–20%",
    "20–25%",
    "25–30%",
    "30–35%",
    "35–40%",
    "Above 40%"
  ];
  const counts = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const rows = Array.isArray(customers) ? customers : [];

  for (let i = 0; i < rows.length; i += 1) {
    const pct = probabilityOf(rows[i]) * 100;

    if (pct < 5) {
      counts[0] += 1;
    } else if (pct < 10) {
      counts[1] += 1;
    } else if (pct < 15) {
      counts[2] += 1;
    } else if (pct < 20) {
      counts[3] += 1;
    } else if (pct < 25) {
      counts[4] += 1;
    } else if (pct < 30) {
      counts[5] += 1;
    } else if (pct < 35) {
      counts[6] += 1;
    } else if (pct < 40) {
      counts[7] += 1;
    } else {
      counts[8] += 1;
    }
  }

  return { labels, counts };
}

/**
 * Sort customers by rank (1 = highest probability) and compute cumulative
 * expected subscriptions as each customer is added to the calling list.
 */
export function calculateCumulativeExpectedSubscriptions(customers) {
  const rows = Array.isArray(customers) ? [...customers] : [];
  rows.sort(function (a, b) {
    return Number(a.rank) - Number(b.rank);
  });

  const contacts = [];
  const expectedSubscriptions = [];
  let runningTotal = 0;

  for (let i = 0; i < rows.length; i += 1) {
    runningTotal += probabilityOf(rows[i]);
    contacts.push(i + 1);
    expectedSubscriptions.push(Number(runningTotal.toFixed(4)));
  }

  return { contacts, expectedSubscriptions };
}

/**
 * Render the P1-P4 priority distribution bar chart.
 */
export function createPriorityChart(canvas, customers) {
  destroyChart("priority");
  const ChartLib = getChartConstructor();
  if (!canvas || !ChartLib) return null;

  const summary = getPriorityCounts(customers);
  const labels = ["P1", "P2", "P3", "P4"];
  const values = [summary.counts.P1, summary.counts.P2, summary.counts.P3, summary.counts.P4];
  const percentages = [
    summary.percentages.P1,
    summary.percentages.P2,
    summary.percentages.P3,
    summary.percentages.P4
  ];

  activeCharts.priority = new ChartLib(canvas, {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Customers",
          data: values,
          backgroundColor: ["#397a62", "#0284c7", "#d97706", "#9aa39c"],
          borderRadius: 4,
          maxBarThickness: 56
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function (context) {
              const count = context.parsed.y;
              const pct = percentages[context.dataIndex] || 0;
              return `${count} customers (${pct.toFixed(1)}%)`;
            }
          }
        }
      },
      scales: {
        x: {
          title: { display: true, text: "Priority Band", color: "#475569" },
          grid: { display: false }
        },
        y: {
          beginAtZero: true,
          ticks: { precision: 0 },
          grid: { color: "#e2e8f0" },
          title: { display: true, text: "Customer Count", color: "#475569" }
        }
      }
    }
  });

  return activeCharts.priority;
}

/**
 * Render the predicted probability distribution histogram.
 */
export function createProbabilityChart(canvas, customers) {
  destroyChart("probability");
  const ChartLib = getChartConstructor();
  if (!canvas || !ChartLib) return null;

  const histogram = calculateProbabilityDistribution(customers);

  activeCharts.probability = new ChartLib(canvas, {
    type: "bar",
    data: {
      labels: histogram.labels,
      datasets: [
        {
          label: "Customers",
          data: histogram.counts,
          backgroundColor: "#081c2d",
          borderRadius: 4,
          maxBarThickness: 44
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function (context) {
              return `${context.parsed.y} customers`;
            }
          }
        }
      },
      scales: {
        x: {
          title: { display: true, text: "Predicted Subscription Probability", color: "#475569" },
          grid: { display: false }
        },
        y: {
          beginAtZero: true,
          ticks: { precision: 0 },
          grid: { color: "#e2e8f0" },
          title: { display: true, text: "Number of Customers", color: "#475569" }
        }
      }
    }
  });

  return activeCharts.probability;
}

/**
 * Render clickable HTML legend pills above the cumulative planning curve so they never overlap the Y-axis.
 */
function renderCumulativeLegend(chart, shortlistSize) {
  const container = document.getElementById("review-cumulative-legend");
  if (!container) return;

  const items = [
    { index: 0, label: "Cumulative expected subscriptions", swatchClass: "legend-swatch-line" }
  ];

  if (chart.data.datasets.length > 1) {
    items.push({
      index: 1,
      label: `Current shortlist (${shortlistSize} customers)`,
      swatchClass: "legend-swatch-dot"
    });
  }

  const pills = items.map((item) => {
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "cumulative-legend-pill";
    pill.setAttribute("aria-pressed", "true");

    const swatch = document.createElement("span");
    swatch.className = item.swatchClass;
    swatch.setAttribute("aria-hidden", "true");

    const text = document.createElement("span");
    text.textContent = item.label;

    pill.append(swatch, text);
    pill.addEventListener("click", () => {
      const currentlyVisible = chart.isDatasetVisible(item.index);
      const nextVisible = !currentlyVisible;
      chart.setDatasetVisibility(item.index, nextVisible);
      chart.update();
      pill.classList.toggle("is-hidden", !nextVisible);
      pill.setAttribute("aria-pressed", String(nextVisible));
    });
    return pill;
  });

  container.replaceChildren(...pills);
}

/**
 * Render the cumulative campaign planning curve with a marker for the active shortlist size.
 */
export function createCumulativeChart(canvas, customers, shortlistSize) {
  destroyChart("cumulative");
  const ChartLib = getChartConstructor();
  if (!canvas || !ChartLib) return null;

  const curve = calculateCumulativeExpectedSubscriptions(customers);
  const totalCustomers = curve.contacts.length;
  const activeShortlist = Number(shortlistSize) || 0;

  const datasets = [
    {
      label: "Cumulative expected subscriptions",
      data: curve.expectedSubscriptions,
      borderColor: "#397a62",
      backgroundColor: "rgba(57, 122, 98, 0.10)",
      fill: true,
      borderWidth: 2,
      pointRadius: totalCustomers <= 25 ? 3 : 0,
      pointHoverRadius: 6,
      pointHoverBackgroundColor: "#397a62",
      pointHoverBorderColor: "#ffffff",
      pointHoverBorderWidth: 2,
      tension: 0.15
    }
  ];

  // Add a highlighted marker point at the manager's current shortlist size
  const markerIndex = activeShortlist - 1;
  if (markerIndex >= 0 && markerIndex < curve.expectedSubscriptions.length) {
    const markerData = [];
    for (let i = 0; i < curve.expectedSubscriptions.length; i += 1) {
      markerData.push(i === markerIndex ? curve.expectedSubscriptions[i] : null);
    }
    datasets.push({
      label: `Current shortlist (${activeShortlist} customers)`,
      data: markerData,
      borderColor: "#26332e",
      backgroundColor: "#26332e",
      pointRadius: 7,
      pointHitRadius: 18,
      pointHoverRadius: 11,
      pointHoverBackgroundColor: "#26332e",
      pointHoverBorderColor: "#ffffff",
      pointHoverBorderWidth: 2,
      showLine: false
    });
  }

  // Draw a subtle vertical dashed crosshair guide line on hover
  const crosshairPlugin = {
    id: "cumulativeCrosshair",
    afterDatasetsDraw: function (chart) {
      const active = chart.tooltip && chart.tooltip._active;
      if (!active || !active.length) return;
      const x = active[0].element.x;
      const { top, bottom } = chart.chartArea;
      const ctx = chart.ctx;
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(15, 23, 42, 0.25)";
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
      ctx.stroke();
      ctx.restore();
    }
  };

  activeCharts.cumulative = new ChartLib(canvas, {
    type: "line",
    data: {
      labels: curve.contacts,
      datasets
    },
    plugins: [crosshairPlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: {
        padding: { top: 8, right: 12, bottom: 4, left: 4 }
      },
      interaction: {
        mode: "index",
        intersect: false
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: "#ffffff",
          titleColor: "#081c2d",
          bodyColor: "#334155",
          borderColor: "#cbd5e1",
          borderWidth: 1,
          padding: 12,
          cornerRadius: 8,
          displayColors: false,
          filter: function (tooltipItem) {
            return tooltipItem.datasetIndex === 0 || !activeCharts.cumulative.isDatasetVisible(0);
          },
          callbacks: {
            title: function (items) {
              if (!items.length) return "";
              const rank = Number(items[0].label) || 0;
              const pct = totalCustomers > 0 ? ((rank / totalCustomers) * 100).toFixed(1) : "0.0";
              return `Customers contacted: ${rank} of ${totalCustomers} (${pct}%)`;
            },
            label: function (context) {
              if (context.parsed.y === null) return "";
              const rank = Number(context.label) || 0;
              const cumExpected = Number(context.parsed.y) || 0;
              const yieldRate = rank > 0 ? ((cumExpected / rank) * 100).toFixed(2) : "0.00";
              const status = activeShortlist > 0 && rank <= activeShortlist
                ? "Within current shortlist"
                : "Outside current shortlist";
              return [
                `Expected subscriptions: ${cumExpected.toFixed(2)}`,
                `Estimated yield rate: ${yieldRate}%`,
                `Status: ${status}`
              ];
            }
          }
        }
      },
      scales: {
        x: {
          title: { display: true, text: "Number of Customers Contacted", color: "#475569" },
          ticks: { maxTicksLimit: 10 },
          grid: { display: false }
        },
        y: {
          beginAtZero: true,
          grid: { color: "#e2e8f0" },
          title: {
            display: true,
            text: "Expected subscriptions",
            color: "#475569",
            padding: { top: 0, bottom: 10 }
          }
        }
      }
    }
  });

  renderCumulativeLegend(activeCharts.cumulative, activeShortlist);
  return activeCharts.cumulative;
}

/**
 * Render the employee workload stacked bar chart (P1-P4 breakdown per employee).
 */
export function createEmployeeWorkloadChart(canvas, assignments) {
  destroyChart("employee");
  const ChartLib = getChartConstructor();
  const list = Array.isArray(assignments) ? assignments : [];
  if (!canvas || !ChartLib || list.length === 0) return null;

  const employeeNames = [];
  const p1Counts = [];
  const p2Counts = [];
  const p3Counts = [];
  const p4Counts = [];

  for (let i = 0; i < list.length; i += 1) {
    const emp = list[i];
    const counts = emp.counts || { P1: 0, P2: 0, P3: 0, P4: 0 };
    employeeNames.push(emp.name);
    p1Counts.push(counts.P1 || 0);
    p2Counts.push(counts.P2 || 0);
    p3Counts.push(counts.P3 || 0);
    p4Counts.push(counts.P4 || 0);
  }

  activeCharts.employee = new ChartLib(canvas, {
    type: "bar",
    data: {
      labels: employeeNames,
      datasets: [
        { label: "P1", data: p1Counts, backgroundColor: "#397a62" },
        { label: "P2", data: p2Counts, backgroundColor: "#0284c7" },
        { label: "P3", data: p3Counts, backgroundColor: "#d97706" },
        { label: "P4", data: p4Counts, backgroundColor: "#9aa39c" }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: "top", align: "start" }
      },
      scales: {
        x: {
          stacked: true,
          title: { display: true, text: "Employee", color: "#475569" },
          grid: { display: false }
        },
        y: {
          stacked: true,
          beginAtZero: true,
          ticks: { precision: 0 },
          grid: { color: "#e2e8f0" },
          title: { display: true, text: "Assigned Customers", color: "#475569" }
        }
      }
    }
  });

  return activeCharts.employee;
}
