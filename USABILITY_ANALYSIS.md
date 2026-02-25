# Ignidash Usability Analysis

## Overview

This document outlines key limitations and unsupported use cases in the current version of Ignidash, along with recommendations for users facing these constraints.

---

## Current Limitations

### 1. **Single Filer Only**

The app supports three filing statuses:

- Single
- Married Filing Jointly
- Head of Household

**Problem:** There is no way to model two separate individuals with different tax situations. If you're married, you must combine both spouses' income/assets into one "Married Filing Jointly" plan.

**Affects:**

- One spouse still working while the other is retired
- Different retirement ages or withdrawal strategies
- Separate Social Security optimization strategies
- Different tax situations or liability preferences

### 2. **Income Requirement for Already-Retired Users**

The app expects active income as a core input for planning.

**Problem:** Fully retired users with no earned income must:

- Create a fake income entry (e.g., "$1/year")
- Or rely solely on portfolio withdrawals and existing retirement distributions

The simulation requires "at least one income" to mark planning as calculation-ready.

### 3. **No Support for Household Planning**

The app models one `filingStatus` per plan and doesn't support:

- Modeling married couples as two coordinated individuals
- Different retirement dates for spouses
- Spousal Social Security benefits
- Household income splitting strategies
- Different life expectancies per person

---

## Common Scenarios That Don't Work Well

| Scenario                                                     | Issue                                                                                           | Workaround                                                                             |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| **Already retired, living on portfolio withdrawals**         | Must fake an income entry                                                                       | Add "$1" annual "retirement withdrawal" income if required                             |
| **Married couple with different retirement ages**            | Can't model separately; must use single combined plan                                           | Create two separate plans and manually coordinate results                              |
| **One spouse working, one retired (mixed household)**        | Filing status forces "Married Filing Jointly" but incomes/expenses can't be separated by person | Model as single plan with combined income/assets; limitations on separate optimization |
| **Optimizing Social Security for both spouses**              | No separate Social Security income tracking per person                                          | Model as best-case combined strategy only                                              |
| **Widow/widower inheriting a portfolio**                     | Can't easily model a single person with no income but significant assets                        | Add nominal income if required by validation rules                                     |
| **Early retiree with only Roth conversions and withdrawals** | No active W-2 income to record                                                                  | Model withdrawals as primary income, use expense rules to adjust                       |
| **Couples with significantly different income levels**       | Forced to use "Married Filing Jointly" which may not reflect actual tax strategy                | Consider separate plans if pursuing different filing statuses                          |

---

## Documentation Gaps

The app's documentation and help pages do not clearly explain:

- Whether the app is designed for individual or household planning
- That active income is required for the simulation to run
- Workarounds or recommendations for retired users with no active income
- That the "Married Filing Jointly" option combines both spouses into a single financial plan

---

## Recommendations for Users

### For Retired Users

- Add a minimal income entry if required by validation (e.g., a "$1/year" placeholder)
- Treat portfolio withdrawals as the main income source, not earned income
- Use the expense and withdrawal rules to model retirement income distribution

### For Married Couples

- If retirement ages or income situations differ significantly, create **separate plans for each person**
- Manually coordinate results between the two plans
- Use the "Married Filing Jointly" status if creating a combined household plan
- Be aware that tax optimization will be applied to the combined scenario only

### For Mixed Retirement Scenarios

- Model the scenario as a combined household with "Married Filing Jointly"
- Use expenses and portfolio withdrawal rules to represent retirement income
- For highly complex situations, consider creating separate plans for each spouse

### For Edge Cases (Widow, Early Retiree, etc.)

- Verify whether income validation requires at least one entry; if so, add a nominal income
- Focus on modeling assets and withdrawal strategies rather than earned income
- Use expense rules and portfolio allocation to fine-tune the plan

---

## Design Philosophy

Ignidash appears to be primarily designed for **accumulation-phase planning** rather than pure retirement income distribution modeling. The app excels at:

- Modeling growth toward retirement goals
- Tax-efficient withdrawal strategies
- Single-person or combined household scenarios
- Portfolio rebalancing and asset allocation

The app is less suited for:

- Complex multi-person household planning
- Scenarios where modeling separate individuals is critical
- Fully retired users with zero earned income

---

## Future Enhancement Suggestions

To improve support for these common scenarios, consider:

1. **Support for dual filers** – Allow creating linked "his" and "hers" plans that can be coordinated
2. **Optional income field** – Make the income requirement optional for fully retired users
3. **Household planning mode** – Add a mode that models married couples with separate optimization per person
4. **Social Security per-person modeling** – Track Social Security benefits and optimization separately for each spouse
5. **Clearer documentation** – Add a "Use Cases" section documenting who the app is designed for and workarounds for edge cases

---

**Last Updated:** February 25, 2026
