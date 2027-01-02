import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";
import { ILearningGapReport, IRecommendation } from "@/types/concept-gap.types";

async function getLearningGaps(courseId: string, courseVersionId: string): Promise<ILearningGapReport> {
  const response = await apiClient.get<ILearningGapReport>(`/quizzes/learning-gaps/${courseId}/${courseVersionId}`);
  return response.data;
}

export function useLearningGaps(courseId: string, courseVersionId: string) {
  return useQuery({
    queryKey: ["learningGaps", courseId, courseVersionId],
    queryFn: () => getLearningGaps(courseId, courseVersionId),
    enabled: !!courseId && !!courseVersionId,
  });
}

async function getRecommendations(courseId: string, courseVersionId: string): Promise<IRecommendation[]> {
  const response = await apiClient.get<IRecommendation[]>(`/quizzes/learning-gaps/${courseId}/${courseVersionId}/recommendations`);
  return response.data;
}

export function useRecommendations(courseId: string, courseVersionId: string) {
  return useQuery({
    queryKey: ["conceptRecommendations", courseId, courseVersionId],
    queryFn: () => getRecommendations(courseId, courseVersionId),
    enabled: !!courseId && !!courseVersionId,
  });
}

export const useGetLearningGaps = useLearningGaps;
export const useGetRecommendations = useRecommendations;
