import { COUNTRIES } from '@enhakkore/shared';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text, TextField, useTheme } from '@/ui';

/** Type to search the same country list the website uses, then tap one. */
export function CountryField({ label, value, onChange, error }: { label: string; value: string; onChange: (name: string) => void; error?: string }) {
  const theme = useTheme();
  const [queryText, setQueryText] = useState(value);
  const matches = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q || q === value.toLowerCase()) return [];
    return COUNTRIES.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 6);
  }, [queryText, value]);
  return (
    <View style={{ gap: theme.space[1] }}>
      <TextField
        label={label}
        value={queryText}
        error={error}
        onChangeText={(text) => {
          setQueryText(text);
          if (text !== value) onChange('');
        }}
        autoCorrect={false}
      />
      {matches.map((country) => (
        <Pressable
          key={country.code}
          accessibilityRole="button"
          onPress={() => {
            setQueryText(country.name);
            onChange(country.name);
          }}
          style={{ minHeight: theme.touchTarget, justifyContent: 'center', paddingHorizontal: theme.space[3], borderBottomWidth: 1, borderColor: theme.colors.border }}
        >
          <Text>{country.name}</Text>
        </Pressable>
      ))}
    </View>
  );
}
