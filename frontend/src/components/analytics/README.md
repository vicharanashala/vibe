# Learning Consistency Calendar (Activity Heatmap)

A contribution-style daily consistency heatmap integrated into the student **Learning Analytics** dashboard, inspired by contribution activity heatmaps.

---

## 📸 Overview

The **Learning Consistency Calendar** visualizes a student's daily study habits, reserved slot fulfillment, and active learning time across all enrolled courses:

- **Contribution Matrix**: Interactive 7-row calendar grid representing days of the week (Sun–Sat) with custom time-range selection (`3M`, `6M`, `12M`).
- **Activity Heatmap**: Color-coded blue intensity levels (`0` through `4`) based on slot utilization and learning duration.
- **Filter Pills**: One-click tags (`All`, individual courses/platforms) to filter calendar metrics and days by course.
- **KPI Metrics**: Real-time summary statistics for Total Learning Time, Average Slot Utilisation, Active Days, and Consecutive Daily Streak.
- **Daily Detail Inspector**: Clicking on any date inspects specific time slots booked, actual minutes watched, fulfillment status, and non-booked learning.

---

## ⚙️ Architecture & Data Sources

The calendar relies on existing ViBe collections without requiring new database migrations or external tracking SDKs:

1. **`slotBookings` Collection**: Tracks reserved study slots (status, start/end windows, reserved hours).
2. **`watchTime` Collection**: Tracks actual video/lesson watch sessions. Synthetic bulk watch-time records are filtered out.
3. **IST Standard (`Asia/Kolkata`)**: All calendar day boundaries, session start/end windows, and date keys consistently follow IST.

### Booking vs Non-Booking Courses
- **Courses with Active Slot Booking**: Intensity is measured by the percentage of reserved time actually spent studying during the booked window.
- **Non-Booking Courses**: Intensity is based on cumulative active learning duration.
- **Off-Slot Study**: Any study time spent outside booked slots is reported as additional study time and does not artificially inflate slot utilization.

---

## 🎨 Intensity Levels

The daily intensity level ($0$ to $4$) is computed as the higher of the day's booked-slot utilization and non-booked learning time:

| Level | Booked Slot Utilisation | Non-Booked Learning Time | Visual Palette |
|:---:|:---:|:---:|:---|
| **0** | No activity / $0\%$ | $0$ mins | `bg-slate-100` / `dark:bg-slate-800` |
| **1** | $< 50\%$ utilisation | $< 30$ mins | `bg-blue-300` / `dark:bg-blue-900` |
| **2** | $50\% - 74\%$ utilisation | $30 - 59$ mins | `bg-blue-400` / `dark:bg-blue-700` |
| **3** | $75\% - 99\%$ utilisation | $60 - 119$ mins | `bg-blue-500` / `dark:bg-blue-600` |
| **4** | $100\%$ fulfilled | $\ge 120$ mins ($2+$ hours) | `bg-blue-600` / `dark:bg-blue-500` (Glow) |

---

## 🔌 API Endpoint

### `GET /api/slot-bookings/my/calendar`

Fetches daily metrics, booking logs, and summary calculations for the authenticated student.

#### Request Query Parameters
| Parameter | Type | Required | Description |
|---|---|:---:|---|
| `from` | `string` (YYYY-MM-DD) | Yes | Start date in IST (max 370 days range) |
| `to` | `string` (YYYY-MM-DD) | Yes | End date in IST (inclusive) |

#### Headers
```http
Authorization: Bearer <Firebase_ID_Token>
```

#### Sample Response Payload
```json
{
  "success": true,
  "data": {
    "from": "2026-08-01",
    "to": "2026-11-05",
    "summary": {
      "totalBookedMinutes": 1440,
      "totalUtilisedBookedMinutes": 1320,
      "totalNonBookedLearningMinutes": 450,
      "totalLearningMinutes": 1770,
      "totalActualLearningMinutes": 1770,
      "activeDays": 28,
      "averageSlotUtilizationPct": 92,
      "currentStreak": 6
    },
    "days": [
      {
        "date": "2026-11-03",
        "bookedMinutes": 120,
        "utilisedBookedMinutes": 120,
        "nonBookedLearningMinutes": 30,
        "additionalLearningMinutes": 0,
        "totalLearningMinutes": 150,
        "actualLearningMinutes": 150,
        "bookedUtilizationPct": 100,
        "intensityLevel": 4,
        "bookings": [
          {
            "bookingId": "booking-101",
            "courseId": "course-xyz",
            "courseVersionId": "ver-1",
            "from": "14:00",
            "to": "16:00",
            "bookedMinutes": 120,
            "utilisedMinutes": 120,
            "utilizationPct": 100,
            "status": "FULFILLED"
          }
        ],
        "nonBookedCourses": []
      }
    ]
  }
}
```

---

## 💻 Frontend Component Usage

Located at:
`frontend/src/components/analytics/LearningConsistencyCalendar.tsx`

Import and place it anywhere within student dashboards or profile analytics:

```tsx
import { LearningConsistencyCalendar } from "@/components/analytics/LearningConsistencyCalendar";

export default function AnalyticsPage() {
  return (
    <div className="container mx-auto p-6">
      <LearningConsistencyCalendar
        courseNames={{
          "course-1:version-1": "Data Structures & Algorithms",
          "course-2:version-1": "Full Stack Web Dev"
        }}
      />
    </div>
  );
}
```

### Local Demo Mode
For offline development or previewing without a live MongoDB database, set the environment flag in `frontend/.env`:
```env
VITE_CALENDAR_DEMO=true
```
When enabled, the calendar populates with realistic mock study sessions, active streaks, and course tags.

---

## 🧪 Testing & Verification

Run the test suite and verify build integrity from the repository root:

```bash
# 1. Run unit tests for calendar business logic
pnpm --filter backend exec vitest run src/modules/setting/tests/learningCalendar.test.ts

# 2. Build the backend
pnpm --filter backend build

# 3. Build the frontend
pnpm --filter frontend build
```

