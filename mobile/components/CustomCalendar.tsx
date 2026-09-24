import React, { useState } from 'react';
import { StyleSheet, Text, View, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

interface CustomCalendarProps {
  selectedDate: string | null;
  onSelectDate: (dateStr: string) => void;
}

export default function CustomCalendar({ selectedDate, onSelectDate }: CustomCalendarProps) {
  const [currentYear, setCurrentYear] = useState(new Date().getFullYear());
  const [currentMonth, setCurrentMonth] = useState(new Date().getMonth());

  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  const daysOfWeek = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  const getDaysInMonth = (year: number, month: number) => {
    return new Date(year, month + 1, 0).getDate();
  };

  const getFirstDayOfMonth = (year: number, month: number) => {
    return new Date(year, month, 1).getDay();
  };

  const handlePrevMonth = () => {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear(currentYear - 1);
    } else {
      setCurrentMonth(currentMonth - 1);
    }
  };

  const handleNextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear(currentYear + 1);
    } else {
      setCurrentMonth(currentMonth + 1);
    }
  };

  const renderCells = () => {
    const cells = [];
    const totalDays = getDaysInMonth(currentYear, currentMonth);
    const firstDayIdx = getFirstDayOfMonth(currentYear, currentMonth);

    for (let i = 0; i < firstDayIdx; i++) {
      cells.push(<View key={`blank-${i}`} style={styles.cell} />);
    }

    const todayStr = new Date().toISOString().substring(0, 10);

    for (let day = 1; day <= totalDays; day++) {
      const monthStr = String(currentMonth + 1).padStart(2, '0');
      const dayStr = String(day).padStart(2, '0');
      const cellDateStr = `${currentYear}-${monthStr}-${dayStr}`;

      const isSelected = selectedDate === cellDateStr;
      const isPast = cellDateStr < todayStr;

      cells.push(
        <TouchableOpacity
          key={`day-${day}`}
          style={[
            styles.cell,
            styles.dayCell,
            isSelected && styles.selectedCell,
            isPast && styles.disabledCell
          ]}
          disabled={isPast}
          onPress={() => onSelectDate(cellDateStr)}
        >
          <Text
            style={[
              styles.dayText,
              isSelected && styles.selectedDayText,
              isPast && styles.disabledDayText
            ]}
          >
            {day}
          </Text>
        </TouchableOpacity>
      );
    }

    return cells;
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handlePrevMonth} style={styles.navBtn}>
          <Ionicons name="chevron-back" size={20} color="#94a3b8" />
        </TouchableOpacity>
        <Text style={styles.headerText}>
          {months[currentMonth]} {currentYear}
        </Text>
        <TouchableOpacity onPress={handleNextMonth} style={styles.navBtn}>
          <Ionicons name="chevron-forward" size={20} color="#94a3b8" />
        </TouchableOpacity>
      </View>

      <View style={styles.weekdaysGrid}>
        {daysOfWeek.map((day, idx) => (
          <View key={`weekday-${idx}`} style={styles.cell}>
            <Text style={styles.weekdayText}>{day}</Text>
          </View>
        ))}
      </View>

      <View style={styles.daysGrid}>{renderCells()}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: 'rgba(15, 23, 42, 0.4)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.06)',
    padding: 12,
    width: '100%',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  navBtn: {
    padding: 6,
  },
  headerText: {
    color: '#ffffff',
    fontSize: 14.5,
    fontWeight: '700',
  },
  weekdaysGrid: {
    flexDirection: 'row',
    marginBottom: 6,
  },
  weekdayText: {
    color: '#64748b',
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
  },
  daysGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  cell: {
    width: '14.28%',
    height: 36,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dayCell: {
    borderRadius: 8,
  },
  dayText: {
    color: '#cbd5e1',
    fontSize: 13,
    fontWeight: '500',
  },
  selectedCell: {
    backgroundColor: '#6366f1',
  },
  selectedDayText: {
    color: '#ffffff',
    fontWeight: '700',
  },
  disabledCell: {
    opacity: 0.25,
  },
  disabledDayText: {
    color: '#64748b',
  },
});
