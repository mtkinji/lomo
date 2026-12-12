import { StyleSheet, View } from 'react-native';
import type {
  SharedMealCartCandidate,
  SharedMealCartProjection,
} from '../../capabilities/meal-planning/domain/sharedMealCart';
import { RecipeArtwork } from '../../capabilities/recipes/components/RecipeArtwork';
import { navigateWhenReady } from '../../navigation/rootNavigationRef';
import { radii, spacing } from '../../theme';
import {
  Button,
  Heading,
  Text,
  VStack,
  SmallSetPickerField,
} from '../../ui/primitives';
import { rankTodayMeals } from './homeTodayModel';

function mealStatus(meal: SharedMealCartCandidate) {
  if (meal.lifecycle === 'idea') return 'Meal idea';
  if (meal.lifecycle === 'ready') return 'Ready to make';
  const count = meal.missingItemCount;
  return count != null && count > 0
    ? `${count} grocery ${count === 1 ? 'item' : 'items'} left`
    : 'Sent to groceries';
}

export function MealForToday({
  cart,
  selectedId,
  onSelect,
}: {
  selectedId: string | null;
  onSelect: (id: string) => void;
  cart: SharedMealCartProjection | null;
}) {
  const choices = rankTodayMeals(cart?.candidates ?? []);
  const meal =
    choices.find((candidate) => candidate.id === selectedId) ?? choices[0];
  const openPlan = () =>
    navigateWhenReady('Food', {
      screen: 'RecipeLibrary',
      params: { openPlan: true },
    });
  if (!meal)
    return (
      <VStack space="sm">
        <Heading variant="sm">
          {cart?.candidates.length
            ? 'Choose a meal together'
            : 'What’s for dinner?'}
        </Heading>
        <Button variant="outline" style={styles.action} onPress={openPlan}>
          Open meal plan
        </Button>
      </VStack>
    );
  const snapshot = meal.recipeSnapshot;
  const media = snapshot?.media;
  const art =
    media &&
    typeof media === 'object' &&
    'storageRef' in media &&
    typeof media.storageRef === 'string'
      ? media.storageRef
      : null;
  const added = new Date(meal.createdAt);
  const addedLabel = Number.isFinite(added.getTime())
    ? added.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    : null;
  const recipeId =
    typeof snapshot?.recipeId === 'string' ? snapshot.recipeId : null;
  const shopping = meal.lifecycle === 'sent' && cart?.groceryListId;
  const openRecipe = () => {
    if (recipeId)
      navigateWhenReady('Food', {
        screen: 'RecipeHome',
        params: { recipeId, source: 'home' },
      });
  };
  const openGroceries = () => {
    if (cart?.groceryListId)
      navigateWhenReady('Food', {
        screen: 'GroceryList',
        params: { listId: cart.groceryListId, entryPoint: 'home' },
      });
  };
  return (
    <VStack space="md">
      <View style={styles.mealHeading}>
        <Button variant="ghost" onPress={openPlan}>
          Meal plan
        </Button>
        {choices.length > 1 ? (
          <SmallSetPickerField
            title="Compare meals"
            accessibilityLabel="Compare meals"
            placeholder="Choose a meal"
            value={meal.id}
            allowDeselect={false}
            options={choices.map((choice) => ({
              value: choice.id,
              label: choice.title,
              subtitle: mealStatus(choice),
            }))}
            onValueChange={onSelect}
            renderTrigger={({ onPress }) => (
              <Button
                variant="ghost"
                onPress={onPress}
              >{`Compare ${choices.length} meals`}</Button>
            )}
          />
        ) : null}
      </View>
      {art ? (
        <RecipeArtwork
          storageRef={art}
          accessibilityLabel={meal.title}
          style={styles.art}
        />
      ) : null}
      <VStack space="xs">
        <Text variant="label" tone="secondary">
          {mealStatus(meal)}
          {addedLabel ? ` · Added ${addedLabel}` : ''}
        </Text>
        <Heading variant="lg">{meal.title}</Heading>
      </VStack>
      <View style={styles.actions}>
        <Button
          variant="outline"
          onPress={shopping ? openGroceries : recipeId ? openRecipe : openPlan}
        >
          {shopping
            ? 'Open grocery list'
            : recipeId
              ? 'Open recipe'
              : 'Review meal'}
        </Button>
        {shopping && recipeId ? (
          <Button variant="ghost" onPress={openRecipe}>
            Recipe
          </Button>
        ) : null}
      </View>
    </VStack>
  );
}

const styles = StyleSheet.create({
  art: { width: '100%', height: 150, borderRadius: radii.card },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  action: { alignSelf: 'flex-start' },
  mealHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
  },
});
