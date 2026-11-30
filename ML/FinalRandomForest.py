# %% [markdown]
# # Bank Campaign Intelligence — ML Development Notebook
#
# **Team Project: Banking Campaign Response Prediction and Contact Prioritization**
#
# ---
#
# ## Section 1: Introduction
#
# ### Problem Statement
#
# Banks run telecalling campaigns to offer term deposits to customers. However,
# calling every customer is expensive and inefficient. Most customers will say "no,"
# wasting the calling agent's time.
#
# ### Business Objective
#
# Build a **decision-support system** that helps campaign managers:
#
# 1. **Predict** the probability that each customer will subscribe to a term deposit.
# 2. **Rank** customers from most likely to least likely to subscribe.
# 3. **Identify high-priority customers** so that limited telecalling capacity is
#    used on the people most likely to say "yes."
# 4. **Estimate** how many subscriptions a campaign can expect from a given calling list.
#
# ### Why Customer Prioritization Matters
#
# A typical campaign has a **~11.7% positive response rate**. If a bank can only call
# 10% of customers, calling randomly would yield roughly 11.7% success. But if the
# model can identify which 10% are most likely to subscribe, the success rate among
# those called could be **2–3× higher** — the same budget, far more subscriptions.
#
# ### What the Model Predicts
#
# The model outputs a **probability between 0 and 1** for each customer, representing
# the estimated likelihood of subscribing to a term deposit. This is *not* a guarantee —
# it is a statistical estimate based on patterns in historical data.
#
# ### Dataset
#
# We use the **UCI Bank Marketing Dataset** (`bank-full.csv`), which contains ~45,211
# records of past campaign contacts with outcomes (`y`: yes/no).
#
# ### Algorithm
#
# **Random Forest Classifier** — an ensemble of decision trees. We chose it because:
# - It handles both numeric and categorical features well.
# - It is robust to outliers and missing values.
# - It provides feature importance for interpretability.
# - It outputs probability estimates via `predict_proba`.

# %% [markdown]
# ---
# ## Section 2: Dataset Loading and Exploration

# %%
# Core imports
import os
import json
import warnings
import datetime

import numpy as np
import pandas as pd
import joblib
import matplotlib.pyplot as plt
import seaborn as sns

from sklearn.compose import ColumnTransformer
from sklearn.pipeline import Pipeline
from sklearn.impute import SimpleImputer
from sklearn.preprocessing import OneHotEncoder
from sklearn.ensemble import RandomForestClassifier
from sklearn.calibration import CalibratedClassifierCV, calibration_curve
from sklearn.model_selection import train_test_split, cross_val_score, StratifiedKFold
from sklearn.metrics import (
    accuracy_score, precision_score, recall_score, f1_score,
    roc_auc_score, average_precision_score, brier_score_loss,
    confusion_matrix, classification_report, roc_curve, precision_recall_curve
)
import sklearn

warnings.filterwarnings("ignore", category=FutureWarning)

# Display settings
pd.set_option("display.max_columns", 20)
plt.rcParams["figure.dpi"] = 100
sns.set_style("whitegrid")

RANDOM_STATE = 42

# Create artifacts directory if it doesn't exist
os.makedirs("artifacts", exist_ok=True)

print(f"Python packages loaded successfully.")
print(f"scikit-learn version: {sklearn.__version__}")
print(f"pandas version: {pd.__version__}")
print(f"numpy version: {np.__version__}")

# %% [markdown]
# ### 2.1 Load the Dataset

# %%
df = pd.read_csv("bank-full.csv", sep=";")
df.columns = df.columns.str.strip()

print(f"Dataset shape: {df.shape[0]} rows × {df.shape[1]} columns")
print(f"\nColumn names:\n{list(df.columns)}")

# %%
print("Data types:\n")
print(df.dtypes)

# %%
print("\nFirst 5 rows:")
df.head()

# %%
print("\nBasic statistics for numeric columns:")
df.describe()

# %% [markdown]
# ### 2.2 Missing Values Check

# %%
missing = df.isnull().sum()
print("Missing values per column:\n")
print(missing[missing > 0] if missing.any() else "No missing values found.")
print(f"\nTotal missing cells: {missing.sum()} out of {df.shape[0] * df.shape[1]}")

# %% [markdown]
# **Observation:** The UCI Bank Marketing dataset has no null values. However, some
# categorical columns contain the value `"unknown"`, which is a valid category
# (not a missing value). Our preprocessing pipeline includes imputation as a safety
# measure for new data at serving time.

# %% [markdown]
# ### 2.3 Duplicate Check

# %%
n_duplicates = df.duplicated().sum()
print(f"Number of duplicate rows: {n_duplicates}")
if n_duplicates > 0:
    print(f"That is {n_duplicates / len(df) * 100:.2f}% of the dataset.")
    print("Note: Duplicates in this dataset may represent different customers with similar profiles.")
    print("We keep them because they are valid data points.")

# %% [markdown]
# ### 2.4 Target Variable Analysis

# %%
target_counts = df["y"].value_counts()
target_pct = df["y"].value_counts(normalize=True) * 100

print("Target variable distribution:")
print(f"  no:  {target_counts['no']:,} ({target_pct['no']:.2f}%)")
print(f"  yes: {target_counts['yes']:,} ({target_pct['yes']:.2f}%)")
print(f"\nImbalance ratio: 1 'yes' for every {target_counts['no'] / target_counts['yes']:.1f} 'no'")

# %%
fig, axes = plt.subplots(1, 2, figsize=(10, 4))

# Bar chart
colors = ["#e74c3c", "#2ecc71"]
target_counts.plot(kind="bar", ax=axes[0], color=colors, edgecolor="black")
axes[0].set_title("Target Distribution (Count)", fontsize=13)
axes[0].set_xlabel("Subscribed to Term Deposit")
axes[0].set_ylabel("Number of Customers")
axes[0].set_xticklabels(["No", "Yes"], rotation=0)
for i, v in enumerate(target_counts):
    axes[0].text(i, v + 300, f"{v:,}", ha="center", fontweight="bold")

# Pie chart
axes[1].pie(target_counts, labels=["No", "Yes"], autopct="%1.1f%%",
            colors=colors, startangle=90, explode=(0, 0.05))
axes[1].set_title("Target Distribution (%)", fontsize=13)

plt.tight_layout()
plt.savefig("artifacts/target_distribution.png", bbox_inches="tight")
plt.show()
print("Figure saved: artifacts/target_distribution.png")

# %% [markdown]
# **Key Observation — Class Imbalance:**
#
# Only ~11.7% of customers subscribed. This means:
#
# - A naive model that always predicts "no" would achieve ~88.3% accuracy but would be
#   completely useless — it would never identify any potential subscriber.
# - **Accuracy alone is misleading.** We must use metrics like Precision, Recall, F1,
#   ROC-AUC, and PR-AUC to properly evaluate our model.
# - We use **stratified splitting** to ensure both train and test sets preserve this ratio.

# %% [markdown]
# ### 2.5 Feature Overview

# %%
print("All columns in the dataset:\n")
for col in df.columns:
    if df[col].dtype == "object":
        unique = df[col].nunique()
        print(f"  {col:15s} (categorical) — {unique} unique values: {df[col].unique()[:8].tolist()}")
    else:
        print(f"  {col:15s} (numeric)     — range: [{df[col].min()}, {df[col].max()}]")

# %% [markdown]
# ---
# ## Section 3: Data Preprocessing
#
# ### Feature Selection
#
# We use **14 features** grouped as follows:
#
# **Numerical features (5):**
# - `age` — customer's age
# - `balance` — average yearly balance in euros
# - `day` — last contact day of the month
# - `pdays` — days since last contact from a previous campaign (-1 = never contacted)
# - `previous` — number of contacts in previous campaigns
#
# **Categorical features (9):**
# - `job` — type of job
# - `marital` — marital status
# - `education` — education level
# - `default` — has credit in default?
# - `housing` — has a housing loan?
# - `loan` — has a personal loan?
# - `contact` — contact communication type
# - `month` — last contact month
# - `poutcome` — outcome of the previous marketing campaign
#
# ### Why We Exclude `duration` and `campaign`
#
# - **`duration`** — the duration (in seconds) of the last phone call. This is only
#   known *after* the call happens. If we include it, the model would be "cheating" —
#   in real use, we need to predict *before* calling the customer. Including duration
#   would cause **data leakage** and produce unrealistically high accuracy.
#
# - **`campaign`** — the number of contacts performed during the *current* campaign.
#   When we are initially prioritizing customers for calling, we do not yet know how
#   many times we will contact them. Including it would leak future information.
#
# ### Target Variable
#
# - `y`: "yes" (subscribed) → 1, "no" (did not subscribe) → 0

# %%
# Define feature groups
numeric_cols = ["age", "balance", "day", "pdays", "previous"]
categorical_cols = ["job", "marital", "education", "default", "housing",
                    "loan", "contact", "month", "poutcome"]
feature_cols = numeric_cols + categorical_cols

print(f"Number of features: {len(feature_cols)}")
print(f"  Numerical:   {numeric_cols}")
print(f"  Categorical: {categorical_cols}")

# Verify duration and campaign are NOT included
for excluded in ["duration", "campaign"]:
    assert excluded not in feature_cols, f"ERROR: {excluded} should NOT be a feature!"
print("\n✓ Confirmed: 'duration' and 'campaign' are correctly excluded.")

# %%
# Prepare features and target
X = df[feature_cols]
y = df["y"].map({"no": 0, "yes": 1})

print(f"Feature matrix shape: {X.shape}")
print(f"Target vector shape:  {y.shape}")
print(f"Target encoding: no → 0, yes → 1")
print(f"  Class 0 (no):  {(y == 0).sum():,}")
print(f"  Class 1 (yes): {(y == 1).sum():,}")

# %% [markdown]
# ### Preprocessing Pipeline
#
# We build a scikit-learn preprocessing pipeline that:
#
# 1. **Numerical features:** Fills missing values with the **median** (robust to outliers).
# 2. **Categorical features:** Fills missing values with the **most frequent** value,
#    then applies **one-hot encoding** (creates binary columns for each category).
#
# Using a pipeline ensures:
# - Preprocessing is fitted only on training data (no data leakage).
# - The same transformations are applied consistently to new data at serving time.
# - The model and preprocessing are saved as a single artifact.

# %%
# Build preprocessing pipeline
cat_pipeline = Pipeline([
    ("imputer", SimpleImputer(strategy="most_frequent")),
    ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
])

preprocessor = ColumnTransformer([
    ("num", SimpleImputer(strategy="median"), numeric_cols),
    ("cat", cat_pipeline, categorical_cols),
])

print("Preprocessing pipeline created:")
print("  Numeric:     MedianImputer")
print("  Categorical: MostFrequentImputer → OneHotEncoder(handle_unknown='ignore')")

# %% [markdown]
# ---
# ## Section 4: Train-Test Split
#
# We split the data into **80% training** and **20% test** sets.
#
# - **Stratification** ensures both sets have the same ~11.7% positive rate.
# - **Fixed random state** (42) makes results reproducible.
# - The test set is **held out completely** — the model never sees it during training
#   or hyperparameter tuning. This gives us an honest estimate of real-world performance.

# %%
X_train, X_test, y_train, y_test = train_test_split(
    X, y, test_size=0.20, random_state=RANDOM_STATE, stratify=y
)

print(f"Training set: {X_train.shape[0]:,} samples ({X_train.shape[0]/len(X)*100:.1f}%)")
print(f"Test set:     {X_test.shape[0]:,} samples ({X_test.shape[0]/len(X)*100:.1f}%)")
print(f"\nTarget distribution in training set:")
print(f"  Class 0 (no):  {(y_train == 0).sum():,} ({(y_train == 0).mean()*100:.2f}%)")
print(f"  Class 1 (yes): {(y_train == 1).sum():,} ({(y_train == 1).mean()*100:.2f}%)")
print(f"\nTarget distribution in test set:")
print(f"  Class 0 (no):  {(y_test == 0).sum():,} ({(y_test == 0).mean()*100:.2f}%)")
print(f"  Class 1 (yes): {(y_test == 1).sum():,} ({(y_test == 1).mean()*100:.2f}%)")

# %% [markdown]
# ---
# ## Section 5: Random Forest Model
#
# ### Why Random Forest?
#
# A Random Forest is an **ensemble** of many decision trees. Each tree is trained on
# a random subset of the data and features. The final prediction is the average
# (for probabilities) or majority vote across all trees.
#
# ### Hyperparameter Explanation
#
# | Parameter | Value | What It Does |
# |---|---|---|
# | `n_estimators` | 200 | Number of trees in the forest. More trees = more stable predictions, but slower training. |
# | `max_depth` | 20 | Maximum depth of each tree. Limits complexity to prevent overfitting. |
# | `min_samples_split` | 20 | A node must have at least 20 samples to be split further. Prevents creating very specific rules. |
# | `min_samples_leaf` | 2 | Each leaf must contain at least 2 samples. Prevents single-sample leaves. |
# | `max_features` | 0.5 | Each tree considers only 50% of features at each split. This decorrelates the trees. |
# | `random_state` | 42 | Fixed seed for reproducibility. |
# | `n_jobs` | -1 | Use all CPU cores for parallel training. |
#
# These parameters provide a good balance between model complexity and generalization.
# They are **selected parameters** based on common best practices for this dataset size
# and class imbalance.

# %%
# Create the full pipeline: preprocessing + Random Forest
rf_model = RandomForestClassifier(
    n_estimators=200,
    max_depth=20,
    min_samples_split=20,
    min_samples_leaf=2,
    max_features=0.5,
    random_state=RANDOM_STATE,
    n_jobs=-1
)

rf_pipeline = Pipeline([
    ("prep", preprocessor),
    ("model", rf_model)
])

print("Random Forest pipeline created.")
print(f"Parameters: {rf_model.get_params()}")

# %% [markdown]
# ### 5.1 Cross-Validation on Training Data
#
# Before evaluating on the test set, we use **5-fold stratified cross-validation**
# on the training data to get a preliminary estimate of model performance.
# This helps us verify that the model generalizes well, not just memorizes training data.

# %%
print("Running 5-fold stratified cross-validation on training data...")
cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=RANDOM_STATE)
cv_scores = cross_val_score(rf_pipeline, X_train, y_train, cv=cv, scoring="roc_auc", n_jobs=-1)

print(f"\nCross-validation ROC-AUC scores: {cv_scores.round(4)}")
print(f"Mean ROC-AUC: {cv_scores.mean():.4f} ± {cv_scores.std():.4f}")

# %% [markdown]
# ### 5.2 Train the Model

# %%
print("Training Random Forest on the full training set...")
rf_pipeline.fit(X_train, y_train)
print("Training complete.")

# Get predictions on the test set
y_pred = rf_pipeline.predict(X_test)
y_proba_uncalibrated = rf_pipeline.predict_proba(X_test)[:, 1]

print(f"\nPredictions generated for {len(X_test):,} test samples.")

# %% [markdown]
# ---
# ## Section 6: Model Evaluation
#
# We evaluate the model on the **unseen test set** (20% of data).
#
# ### Why Multiple Metrics?
#
# With ~88.3% negative and ~11.7% positive, a model that always predicts "no" gets
# 88.3% accuracy. That is why we need:
#
# - **Precision:** Of all customers the model predicted as "yes," how many actually subscribed?
# - **Recall (Sensitivity):** Of all actual subscribers, how many did the model find?
# - **F1-Score:** Harmonic mean of precision and recall — balances both.
# - **ROC-AUC:** Area under the ROC curve — measures how well the model separates the two classes
#   across all threshold choices. 1.0 = perfect, 0.5 = random guessing.
# - **PR-AUC:** Area under the precision-recall curve — especially important for imbalanced data
#   because it focuses on the positive class.

# %%
# Calculate all metrics
accuracy = accuracy_score(y_test, y_pred)
precision = precision_score(y_test, y_pred)
recall = recall_score(y_test, y_pred)
f1 = f1_score(y_test, y_pred)
roc_auc = roc_auc_score(y_test, y_proba_uncalibrated)
pr_auc = average_precision_score(y_test, y_proba_uncalibrated)

print("=" * 55)
print("  UNCALIBRATED RANDOM FOREST — TEST SET METRICS")
print("=" * 55)
print(f"  Accuracy:    {accuracy:.4f}")
print(f"  Precision:   {precision:.4f}")
print(f"  Recall:      {recall:.4f}")
print(f"  F1-Score:    {f1:.4f}")
print(f"  ROC-AUC:     {roc_auc:.4f}")
print(f"  PR-AUC:      {pr_auc:.4f}")
print("=" * 55)

# %%
print("\nDetailed Classification Report:\n")
print(classification_report(y_test, y_pred, target_names=["No (0)", "Yes (1)"]))

# %% [markdown]
# ### 6.1 Confusion Matrix

# %%
cm = confusion_matrix(y_test, y_pred)

fig, ax = plt.subplots(figsize=(6, 5))
sns.heatmap(cm, annot=True, fmt="d", cmap="Blues",
            xticklabels=["Predicted No", "Predicted Yes"],
            yticklabels=["Actual No", "Actual Yes"], ax=ax)
ax.set_title("Confusion Matrix — Uncalibrated Random Forest", fontsize=13)
ax.set_ylabel("Actual")
ax.set_xlabel("Predicted")
plt.tight_layout()
plt.savefig("artifacts/confusion_matrix.png", bbox_inches="tight")
plt.show()

tn, fp, fn, tp = cm.ravel()
print(f"True Negatives:  {tn:,} — correctly identified as 'no'")
print(f"False Positives: {fp:,} — predicted 'yes' but actually 'no'")
print(f"False Negatives: {fn:,} — predicted 'no' but actually 'yes'")
print(f"True Positives:  {tp:,} — correctly identified as 'yes'")

# %% [markdown]
# ### 6.2 ROC Curve

# %%
fpr, tpr, thresholds_roc = roc_curve(y_test, y_proba_uncalibrated)

fig, ax = plt.subplots(figsize=(7, 6))
ax.plot(fpr, tpr, color="#2ecc71", linewidth=2, label=f"Random Forest (AUC = {roc_auc:.4f})")
ax.plot([0, 1], [0, 1], color="gray", linewidth=1, linestyle="--", label="Random Classifier (AUC = 0.5)")
ax.set_xlabel("False Positive Rate", fontsize=12)
ax.set_ylabel("True Positive Rate", fontsize=12)
ax.set_title("ROC Curve", fontsize=14)
ax.legend(fontsize=11)
ax.grid(True, alpha=0.3)
plt.tight_layout()
plt.savefig("artifacts/roc_curve.png", bbox_inches="tight")
plt.show()
print(f"ROC-AUC = {roc_auc:.4f}")
print("The curve above the diagonal means the model is better than random guessing.")

# %% [markdown]
# ### 6.3 Precision-Recall Curve
#
# The PR curve is particularly important for our imbalanced dataset. It shows the
# trade-off between precision and recall at different classification thresholds.
# A higher curve means the model can find more positives without too many false alarms.

# %%
prec_curve, rec_curve, thresholds_pr = precision_recall_curve(y_test, y_proba_uncalibrated)

fig, ax = plt.subplots(figsize=(7, 6))
ax.plot(rec_curve, prec_curve, color="#e74c3c", linewidth=2,
        label=f"Random Forest (PR-AUC = {pr_auc:.4f})")
baseline = y_test.mean()
ax.axhline(y=baseline, color="gray", linewidth=1, linestyle="--",
           label=f"Baseline (positive rate = {baseline:.3f})")
ax.set_xlabel("Recall", fontsize=12)
ax.set_ylabel("Precision", fontsize=12)
ax.set_title("Precision-Recall Curve", fontsize=14)
ax.legend(fontsize=11)
ax.grid(True, alpha=0.3)
plt.tight_layout()
plt.savefig("artifacts/precision_recall_curve.png", bbox_inches="tight")
plt.show()
print(f"PR-AUC = {pr_auc:.4f}")

# %% [markdown]
# ---
# ## Section 7: Business-Oriented Evaluation
#
# This is where ML meets business. A campaign manager doesn't care about ROC-AUC —
# they care about: **"If I can only call K customers, how many will subscribe?"**
#
# ### Key Business Metrics
#
# - **Precision@K:** Among the top K customers (by predicted probability), what fraction
#   actually subscribed?
# - **Lift@K:** How much better is the model compared to random selection?
#   Lift = Precision@K ÷ Overall positive rate.
# - **Expected Subscriptions:** Sum of predicted probabilities for the top K customers.
#   This is an *estimate*, not a guarantee.
#
# We evaluate at calling capacities of **5%, 10%, and 20%** of the test population.

# %%
# Sort test set by predicted probability (highest first)
sorted_indices = np.argsort(y_proba_uncalibrated)[::-1]
y_test_sorted = y_test.values[sorted_indices]
y_proba_sorted = y_proba_uncalibrated[sorted_indices]

overall_positive_rate = y_test.mean()
test_size = len(y_test)

print("=" * 70)
print("  BUSINESS EVALUATION: CUSTOMER PRIORITIZATION")
print("=" * 70)
print(f"  Test population:       {test_size:,} customers")
print(f"  Overall positive rate: {overall_positive_rate:.4f} ({overall_positive_rate*100:.2f}%)")
print(f"  Total actual positives in test set: {y_test.sum():,}")
print("=" * 70)

# %%
# Evaluate at different calling capacities
capacities = [0.05, 0.10, 0.20]

print(f"\n{'Calling Capacity':<20} {'K':<8} {'Actual Yes':<12} {'Precision@K':<14} "
      f"{'Lift@K':<10} {'Expected Subs':<15}")
print("-" * 80)

business_results = []
for pct in capacities:
    k = int(test_size * pct)
    top_k_actual = y_test_sorted[:k]
    top_k_proba = y_proba_sorted[:k]

    actual_positives = top_k_actual.sum()
    precision_at_k = actual_positives / k
    lift_at_k = precision_at_k / overall_positive_rate
    expected_subs = top_k_proba.sum()

    business_results.append({
        "capacity_pct": pct,
        "k": k,
        "actual_positives": int(actual_positives),
        "precision_at_k": precision_at_k,
        "lift_at_k": lift_at_k,
        "expected_subscriptions": expected_subs
    })

    print(f"  {pct*100:.0f}% ({k:,} calls){'':<5} {k:<8} {actual_positives:<12} "
          f"{precision_at_k:<14.4f} {lift_at_k:<10.2f} {expected_subs:<15.2f}")

print("-" * 80)

# %% [markdown]
# ### How to Interpret These Results
#
# - **Lift > 1** means the model is better than calling randomly. A lift of 2.5× at 10%
#   capacity means that calling the model's top 10% yields 2.5 times more subscribers
#   than calling a random 10%.
#
# - **Expected subscriptions** is calculated as the sum of predicted probabilities.
#   For example, if 100 customers each have a predicted probability of 0.3, we expect
#   about 30 subscriptions — but we do not know *which* 30 will subscribe.
#
# - **Precision@K** tells the campaign manager: "Out of the K people you call, this
#   fraction are likely to say yes."

# %%
# Cumulative gains chart
fig, axes = plt.subplots(1, 2, figsize=(14, 5))

# Cumulative gains
percentages = np.arange(1, len(y_test_sorted) + 1) / len(y_test_sorted)
cumulative_gains = np.cumsum(y_test_sorted) / y_test_sorted.sum()

axes[0].plot(percentages * 100, cumulative_gains * 100, color="#2ecc71", linewidth=2,
             label="Random Forest Model")
axes[0].plot([0, 100], [0, 100], color="gray", linewidth=1, linestyle="--",
             label="Random Selection")
axes[0].set_xlabel("% of Customers Called (ranked by model)", fontsize=11)
axes[0].set_ylabel("% of All Subscribers Captured", fontsize=11)
axes[0].set_title("Cumulative Gains Chart", fontsize=13)
axes[0].legend(fontsize=10)
axes[0].grid(True, alpha=0.3)
# Mark the capacity points
for res in business_results:
    pct = res["capacity_pct"]
    idx = int(pct * len(y_test_sorted)) - 1
    gain = cumulative_gains[idx] * 100
    axes[0].plot(pct * 100, gain, "ro", markersize=8)
    axes[0].annotate(f"{pct*100:.0f}% → {gain:.1f}%",
                     xy=(pct * 100, gain), xytext=(pct * 100 + 5, gain - 5),
                     fontsize=9, fontweight="bold")

# Lift chart
lift_values = []
for i in range(1, len(y_test_sorted) + 1):
    p_at_i = y_test_sorted[:i].mean()
    lift_values.append(p_at_i / overall_positive_rate)

axes[1].plot(percentages * 100, lift_values, color="#e74c3c", linewidth=2)
axes[1].axhline(y=1, color="gray", linewidth=1, linestyle="--", label="No Lift (random)")
axes[1].set_xlabel("% of Customers Called (ranked by model)", fontsize=11)
axes[1].set_ylabel("Lift", fontsize=11)
axes[1].set_title("Lift Chart", fontsize=13)
axes[1].legend(fontsize=10)
axes[1].grid(True, alpha=0.3)

plt.tight_layout()
plt.savefig("artifacts/business_evaluation.png", bbox_inches="tight")
plt.show()

# %% [markdown]
# ---
# ## Section 8: Probability Calibration
#
# ### What Is Probability Calibration?
#
# When a model says a customer has a 0.30 probability of subscribing, ideally ~30% of
# all customers with that prediction should actually subscribe. If the model's
# probabilities do not match the observed frequencies, the model is **miscalibrated**.
#
# ### Why Calibration Matters for Banks
#
# A campaign manager might ask: *"If I call 100 customers each with 30% probability,
# how many subscriptions should I expect?"* The answer should be ~30. If the model's
# probabilities are poorly calibrated, this estimate will be wrong, leading to
# incorrect resource allocation.
#
# ### Our Approach
#
# We compare:
# 1. **Uncalibrated Random Forest** — raw `predict_proba` output.
# 2. **Calibrated Random Forest** — using `CalibratedClassifierCV` with **isotonic
#    calibration** (a non-parametric method that fits a monotonic function to map
#    raw probabilities to calibrated ones).
#
# **Important:** Calibration is fitted using only training data (via internal
# cross-validation), never the test set.
#
# ### Why Customers May Have Identical Probabilities
#
# Random Forest predictions are averages of many trees. With a finite number of trees
# and limited leaf diversity, customers with similar feature values often land in the
# same tree leaves, producing identical probability estimates. Isotonic calibration
# can further cluster probabilities because it maps continuous scores through a
# step function. This is expected behavior, not an error.

# %%
print("Training calibrated model using isotonic calibration (cv=3) on training data...")
calibrated_pipeline = CalibratedClassifierCV(
    estimator=rf_pipeline,
    method="isotonic",
    cv=3
)
calibrated_pipeline.fit(X_train, y_train)
print("Calibration complete.")

y_proba_calibrated = calibrated_pipeline.predict_proba(X_test)[:, 1]

# %% [markdown]
# ### 8.1 Calibration Comparison

# %%
# Calculate Brier scores
brier_uncalibrated = brier_score_loss(y_test, y_proba_uncalibrated)
brier_calibrated = brier_score_loss(y_test, y_proba_calibrated)

# Calculate AUC for both
roc_auc_calibrated = roc_auc_score(y_test, y_proba_calibrated)
pr_auc_calibrated = average_precision_score(y_test, y_proba_calibrated)

print("=" * 60)
print("  CALIBRATION COMPARISON")
print("=" * 60)
print(f"{'Metric':<25} {'Uncalibrated':<18} {'Calibrated':<18}")
print("-" * 60)
print(f"{'Brier Score':<25} {brier_uncalibrated:<18.6f} {brier_calibrated:<18.6f}")
print(f"{'ROC-AUC':<25} {roc_auc:<18.6f} {roc_auc_calibrated:<18.6f}")
print(f"{'PR-AUC':<25} {pr_auc:<18.6f} {pr_auc_calibrated:<18.6f}")
print("-" * 60)
print(f"\nBrier Score: lower is better (0 = perfect calibration).")
if brier_calibrated < brier_uncalibrated:
    brier_improvement = (brier_uncalibrated - brier_calibrated) / brier_uncalibrated * 100
    print(f"Calibration IMPROVED Brier score by {brier_improvement:.2f}%.")
else:
    print("Calibration did NOT improve Brier score.")

# %%
# Calibration curves
fig, axes = plt.subplots(1, 2, figsize=(14, 5))

# Calibration curve
for name, proba, color in [("Uncalibrated RF", y_proba_uncalibrated, "#3498db"),
                            ("Calibrated RF", y_proba_calibrated, "#e74c3c")]:
    fraction_positives, mean_predicted = calibration_curve(
        y_test, proba, n_bins=10, strategy="uniform"
    )
    axes[0].plot(mean_predicted, fraction_positives, "o-", color=color, linewidth=2, label=name)

axes[0].plot([0, 1], [0, 1], color="gray", linewidth=1, linestyle="--", label="Perfectly Calibrated")
axes[0].set_xlabel("Mean Predicted Probability", fontsize=11)
axes[0].set_ylabel("Fraction of Positives (Actual)", fontsize=11)
axes[0].set_title("Calibration Curve (Reliability Diagram)", fontsize=13)
axes[0].legend(fontsize=10)
axes[0].grid(True, alpha=0.3)

# Probability distribution comparison
axes[1].hist(y_proba_uncalibrated, bins=50, alpha=0.6, color="#3498db",
             label="Uncalibrated", density=True)
axes[1].hist(y_proba_calibrated, bins=50, alpha=0.6, color="#e74c3c",
             label="Calibrated", density=True)
axes[1].set_xlabel("Predicted Probability", fontsize=11)
axes[1].set_ylabel("Density", fontsize=11)
axes[1].set_title("Probability Distribution Comparison", fontsize=13)
axes[1].legend(fontsize=10)
axes[1].grid(True, alpha=0.3)

plt.tight_layout()
plt.savefig("artifacts/calibration_comparison.png", bbox_inches="tight")
plt.show()

# %% [markdown]
# ### 8.2 Calibration Decision

# %%
# Determine which model to use for deployment
if brier_calibrated < brier_uncalibrated:
    use_calibration = True
    print("DECISION: Use CALIBRATED model for deployment.")
    print(f"  Reason: Calibration improved Brier score ({brier_uncalibrated:.6f} → {brier_calibrated:.6f}).")
    print("  Calibrated probabilities are more trustworthy for business estimates.")
    final_y_proba = y_proba_calibrated
    final_roc_auc = roc_auc_calibrated
    final_pr_auc = pr_auc_calibrated
    final_brier = brier_calibrated
else:
    use_calibration = False
    print("DECISION: Use UNCALIBRATED model for deployment.")
    print(f"  Reason: Calibration did not improve Brier score.")
    print("  The uncalibrated model's probabilities are already well-calibrated.")
    final_y_proba = y_proba_uncalibrated
    final_roc_auc = roc_auc
    final_pr_auc = pr_auc
    final_brier = brier_uncalibrated

final_y_pred = (final_y_proba >= 0.5).astype(int)
final_accuracy = accuracy_score(y_test, final_y_pred)
final_precision = precision_score(y_test, final_y_pred)
final_recall = recall_score(y_test, final_y_pred)
final_f1 = f1_score(y_test, final_y_pred)

print(f"\nFinal model test metrics:")
print(f"  Accuracy:    {final_accuracy:.4f}")
print(f"  Precision:   {final_precision:.4f}")
print(f"  Recall:      {final_recall:.4f}")
print(f"  F1-Score:    {final_f1:.4f}")
print(f"  ROC-AUC:     {final_roc_auc:.4f}")
print(f"  PR-AUC:      {final_pr_auc:.4f}")
print(f"  Brier Score: {final_brier:.6f}")

# %% [markdown]
# ---
# ## Section 9: Feature Importance
#
# Random Forest provides **feature importance** based on how much each feature
# reduces impurity (Gini impurity) across all trees. Features that cause larger
# reductions are considered more important.
#
# **Caution:** Feature importance shows which features the model *relies on* for
# predictions. It does **not** prove that those features *cause* subscription.
# Correlation is not causation.

# %%
# Get feature names after one-hot encoding
# Fit the preprocessor on training data to get feature names
preprocessor_fitted = rf_pipeline.named_steps["prep"]
num_feature_names = numeric_cols
cat_feature_names = list(preprocessor_fitted.named_transformers_["cat"]
                         .named_steps["onehot"].get_feature_names_out(categorical_cols))
all_feature_names = num_feature_names + cat_feature_names

# Get feature importances from the trained Random Forest
importances = rf_pipeline.named_steps["model"].feature_importances_

# Create a DataFrame and sort
importance_df = pd.DataFrame({
    "Feature": all_feature_names,
    "Importance": importances
}).sort_values("Importance", ascending=False)

# Show top 20 features
print("Top 20 Most Important Features:\n")
for i, (_, row) in enumerate(importance_df.head(20).iterrows(), 1):
    print(f"  {i:2d}. {row['Feature']:<30s} {row['Importance']:.4f}")

# %%
# Visualize top 20 features
fig, ax = plt.subplots(figsize=(10, 8))
top20 = importance_df.head(20).sort_values("Importance", ascending=True)
colors = plt.cm.viridis(np.linspace(0.3, 0.9, len(top20)))

ax.barh(top20["Feature"], top20["Importance"], color=colors, edgecolor="black", linewidth=0.5)
ax.set_xlabel("Feature Importance (Gini)", fontsize=12)
ax.set_title("Top 20 Most Important Features — Random Forest", fontsize=14)
ax.grid(True, alpha=0.3, axis="x")
plt.tight_layout()
plt.savefig("artifacts/feature_importance.png", bbox_inches="tight")
plt.show()

# %% [markdown]
# ### Feature Importance — Grouped by Original Column
#
# Since one-hot encoding creates multiple columns from each categorical feature,
# it is useful to see the total importance of each *original* feature.

# %%
# Aggregate importance by original feature
grouped_importance = {}
for feat, imp in zip(all_feature_names, importances):
    # Find the original column name
    original = feat
    for cat_col in categorical_cols:
        if feat.startswith(cat_col + "_"):
            original = cat_col
            break
    grouped_importance[original] = grouped_importance.get(original, 0) + imp

grouped_df = pd.DataFrame(list(grouped_importance.items()),
                           columns=["Original Feature", "Total Importance"])
grouped_df = grouped_df.sort_values("Total Importance", ascending=False)

print("Feature Importance — Grouped by Original Column:\n")
for _, row in grouped_df.iterrows():
    bar = "█" * int(row["Total Importance"] * 100)
    print(f"  {row['Original Feature']:<15s} {row['Total Importance']:.4f}  {bar}")

# %%
fig, ax = plt.subplots(figsize=(8, 5))
grouped_sorted = grouped_df.sort_values("Total Importance", ascending=True)
colors2 = ["#2ecc71" if f in numeric_cols else "#3498db" for f in grouped_sorted["Original Feature"]]
ax.barh(grouped_sorted["Original Feature"], grouped_sorted["Total Importance"],
        color=colors2, edgecolor="black", linewidth=0.5)
ax.set_xlabel("Total Feature Importance", fontsize=12)
ax.set_title("Feature Importance by Original Column", fontsize=14)

# Legend
from matplotlib.patches import Patch
legend_elements = [Patch(facecolor="#2ecc71", label="Numeric"),
                   Patch(facecolor="#3498db", label="Categorical")]
ax.legend(handles=legend_elements, loc="lower right", fontsize=10)
ax.grid(True, alpha=0.3, axis="x")
plt.tight_layout()
plt.savefig("artifacts/feature_importance_grouped.png", bbox_inches="tight")
plt.show()

# %% [markdown]
# ---
# ## Section 10: Final Model Training and Export
#
# Now we train the **final deployment model** on the full dataset (all 45,211 records).
# This gives the model the maximum amount of data to learn from.
#
# - The test metrics reported above are from the holdout evaluation and remain valid.
# - The final model uses the same pipeline and hyperparameters.
# - We save it as a `.joblib` file compatible with the FastAPI backend.

# %%
# Build fresh pipeline for final training (must not be pre-fitted)
final_preprocessor = ColumnTransformer([
    ("num", SimpleImputer(strategy="median"), numeric_cols),
    ("cat", Pipeline([
        ("imputer", SimpleImputer(strategy="most_frequent")),
        ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
    ]), categorical_cols),
])

final_rf = RandomForestClassifier(
    n_estimators=200,
    max_depth=20,
    min_samples_split=20,
    min_samples_leaf=2,
    max_features=0.5,
    random_state=RANDOM_STATE,
    n_jobs=-1
)

final_base_pipeline = Pipeline([
    ("prep", final_preprocessor),
    ("model", final_rf)
])

if use_calibration:
    print("Training CALIBRATED final model on the complete dataset...")
    final_model = CalibratedClassifierCV(estimator=final_base_pipeline, method="isotonic", cv=3)
    final_model.fit(X, y)
    calibration_method = "isotonic, cv=3"
    selected_model_name = "Calibrated Random Forest"
else:
    print("Training UNCALIBRATED final model on the complete dataset...")
    final_base_pipeline.fit(X, y)
    final_model = final_base_pipeline
    calibration_method = "none"
    selected_model_name = "Random Forest"

print("Final model training complete.")

# %%
# Verify the model works correctly
test_proba = final_model.predict_proba(X[:5])
print(f"Model predict_proba shape: {test_proba.shape}")
print(f"Model classes: {final_model.classes_}")
print(f"Feature names: {list(final_model.feature_names_in_)}")
assert list(final_model.feature_names_in_) == feature_cols, "Feature name mismatch!"
print("✓ All checks passed.")

# %%
# Save model artifact
output_dir = "artifacts"
os.makedirs(output_dir, exist_ok=True)

# Save as model_pipeline.joblib (the name the FastAPI backend expects)
model_path = os.path.join(output_dir, "model_pipeline.joblib")
joblib.dump(final_model, model_path, compress=3)
print(f"Model saved to: {model_path}")
print(f"File size: {os.path.getsize(model_path) / (1024*1024):.1f} MB")

# Also save as final_RandomForest.joblib for the ML folder
alt_model_path = os.path.join(output_dir, "final_RandomForest.joblib")
joblib.dump(final_model, alt_model_path, compress=3)
print(f"Model also saved to: {alt_model_path}")

# %% [markdown]
# ### 10.1 Generate Model Metadata

# %%
# Collect test metrics (from holdout evaluation — these are real, not fabricated)
test_metrics = {
    "accuracy": round(float(final_accuracy), 6),
    "precision": round(float(final_precision), 6),
    "recall": round(float(final_recall), 6),
    "f1_score": round(float(final_f1), 6),
    "roc_auc": round(float(final_roc_auc), 6),
    "pr_auc": round(float(final_pr_auc), 6),
    "brier_score": round(float(final_brier), 6),
    "test_set_size": int(len(y_test)),
    "test_positives": int(y_test.sum()),
    "test_negatives": int((y_test == 0).sum()),
}

metadata = {
    "model_name": "Calibrated Random Forest Pipeline" if use_calibration else "Random Forest Pipeline",
    "model_version": "2.0.0",
    "algorithm": "RandomForestClassifier with Isotonic Calibration" if use_calibration
                 else "RandomForestClassifier",
    "selected_model": selected_model_name,
    "what_is_predicted": "term-deposit subscription probability",
    "positive_class": {"label": "yes", "encoded_value": 1},
    "hyperparameters": {
        "n_estimators": 200,
        "max_depth": 20,
        "min_samples_split": 20,
        "min_samples_leaf": 2,
        "max_features": 0.5,
        "random_state": 42,
        "n_jobs": -1
    },
    "model_features": feature_cols,
    "target_variable": "y",
    "dataset": {
        "source": "bank-full.csv",
        "total_rows": len(df),
        "positive_class_count": int(y.sum()),
        "negative_class_count": int((y == 0).sum()),
        "positive_rate": round(float(y.mean()), 6),
    },
    "train_test_split": {
        "test_size": 0.20,
        "stratified": True,
        "random_state": 42,
        "train_samples": int(len(X_train)),
        "test_samples": int(len(X_test)),
    },
    "test_metrics": test_metrics,
    "calibration": calibration_method,
    "cross_validation_roc_auc": {
        "mean": round(float(cv_scores.mean()), 6),
        "std": round(float(cv_scores.std()), 6),
        "folds": 5,
    },
    "excluded_features": {
        "duration": "Only known after the call — would cause data leakage.",
        "campaign": "Contacts during current campaign — unavailable at prioritization time."
    },
    "scikit_learn_version": sklearn.__version__,
    "created_at": str(datetime.datetime.now()),
}

metadata_path = os.path.join(output_dir, "model_metadata.json")
with open(metadata_path, "w") as f:
    json.dump(metadata, f, indent=2)

print(f"\nModel metadata saved to: {metadata_path}")
print(f"\nTest metrics (from holdout evaluation):")
for k, v in test_metrics.items():
    print(f"  {k}: {v}")

# %% [markdown]
# ### 10.2 Generate Training Profile

# %%
# Save training profile with known categories (used by FastAPI for warnings)
training_profile = {
    "dataset_source": "bank-full.csv",
    "total_training_rows": len(df),
    "positive_classes_yes": int(y.sum()),
    "negative_classes_no": int((y == 0).sum()),
    "class_imbalance_ratio": f"{y.mean()*100:.2f}% positive",
    "random_state": RANDOM_STATE,
    "calibration_method": calibration_method.split(",")[0] if use_calibration else "none",
    "cv_folds": 3 if use_calibration else 0,
    "categorical": {
        col: sorted(df[col].unique().tolist()) for col in categorical_cols
    }
}

profile_path = os.path.join(output_dir, "training_profile.json")
with open(profile_path, "w") as f:
    json.dump(training_profile, f, indent=2)

print(f"Training profile saved to: {profile_path}")

# %% [markdown]
# ### 10.3 Generate Sample Expected Predictions

# %%
# Load the sample campaign CSV and generate expected predictions
sample_path = os.path.join(output_dir, "sample_campaign.csv")
if os.path.exists(sample_path):
    sample_df = pd.read_csv(sample_path, sep=";")
    sample_df.columns = sample_df.columns.str.strip()

    # Get model features only
    sample_X = sample_df[feature_cols]
    sample_proba = final_model.predict_proba(sample_X)[:, list(final_model.classes_).index(1)]

    # Save expected predictions
    expected_df = pd.DataFrame({
        "age": sample_df["age"],
        "job": sample_df["job"],
        "marital": sample_df["marital"],
        "balance": sample_df["balance"],
        "subscription_probability": sample_proba,
        "priority_ranking": pd.Series(sample_proba).rank(ascending=False, method="min").astype(int),
    })
    expected_path = os.path.join(output_dir, "sample_expected_predictions.csv")
    expected_df.to_csv(expected_path, index=False)
    print(f"Sample expected predictions saved to: {expected_path}")
    print(expected_df.to_string(index=False))
else:
    print(f"Warning: {sample_path} not found — skipping sample predictions.")

# %% [markdown]
# ---
# ## Summary
#
# ### What We Built
#
# A complete ML pipeline for the Bank Campaign Intelligence system:
#
# 1. **Loaded and explored** the UCI Bank Marketing dataset (45,211 records).
# 2. **Preprocessed** data with median imputation, most-frequent imputation, and
#    one-hot encoding — all within a scikit-learn pipeline.
# 3. **Trained** a Random Forest classifier with carefully selected hyperparameters.
# 4. **Evaluated** on a held-out test set with multiple metrics (accuracy, precision,
#    recall, F1, ROC-AUC, PR-AUC).
# 5. **Performed business evaluation** with Precision@K, Lift@K, and expected
#    subscriptions at realistic calling capacities.
# 6. **Investigated probability calibration** and chose the best approach based on
#    actual Brier score comparison.
# 7. **Analyzed feature importance** to understand what drives predictions.
# 8. **Exported** the final model, metadata, and training profile for the FastAPI backend.
#
# ### Key Takeaway
#
# The model enables a bank to prioritize its calling list so that limited telecalling
# capacity is focused on customers most likely to subscribe — leading to more
# subscriptions per call and better campaign ROI.

# %%
print("\n" + "=" * 60)
print("  NOTEBOOK EXECUTION COMPLETE")
print("=" * 60)
print(f"  Model:    {selected_model_name}")
print(f"  Artifact: {model_path}")
print(f"  Metadata: {metadata_path}")
print(f"  sklearn:  {sklearn.__version__}")
print("=" * 60)
