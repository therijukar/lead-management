import React from 'react';
import { StyleSheet, Text, View, TouchableOpacity } from 'react-native';

interface InterestSegmentProps {
  value: string | null;
  onChange: (val: string | null) => void;
}

export default function InterestSegment({ value, onChange }: InterestSegmentProps) {
  const handleToggle = (val: string) => {
    if (value === val) {
      onChange(null);
    } else {
      onChange(val);
    }
  };

  return (
    <View style={styles.container}>
      <TouchableOpacity
        style={[
          styles.btn,
          value === 'interested' && styles.activeInterested
        ]}
        onPress={() => handleToggle('interested')}
        activeOpacity={0.7}
      >
        <Text
          style={[
            styles.btnText,
            value === 'interested' ? styles.textInterested : styles.textInactive
          ]}
        >
          🔥 Interested
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={[
          styles.btn,
          value === 'not_interested' && styles.activeNotInterested
        ]}
        onPress={() => handleToggle('not_interested')}
        activeOpacity={0.7}
      >
        <Text
          style={[
            styles.btnText,
            value === 'not_interested' ? styles.textNotInterested : styles.textInactive
          ]}
        >
          ❄️ Not Interested
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    gap: 8,
    width: '100%',
    marginTop: 4,
  },
  btn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.06)',
    backgroundColor: 'rgba(15, 23, 42, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  textInactive: {
    color: '#94a3b8',
  },
  activeInterested: {
    backgroundColor: 'rgba(34, 197, 94, 0.12)',
    borderColor: 'rgba(34, 197, 94, 0.3)',
    shadowColor: '#22c55e',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
  },
  textInterested: {
    color: '#4ade80',
  },
  activeNotInterested: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderColor: 'rgba(239, 68, 68, 0.3)',
    shadowColor: '#ef4444',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
  },
  textNotInterested: {
    color: '#f87171',
  },
});
