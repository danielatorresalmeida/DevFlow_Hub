package com.devflowhub.backend.service;

import com.devflowhub.backend.domain.DomainValues;
import com.devflowhub.backend.domain.ProjectMembershipStatus;
import com.devflowhub.backend.entity.Task;
import com.devflowhub.backend.exception.InvalidOperationException;

import com.devflowhub.backend.repository.CollaboratorRepository;
import com.devflowhub.backend.repository.ProjectRepository;
import com.devflowhub.backend.repository.TaskRepository;
import com.devflowhub.backend.security.CurrentCollaboratorResolver;
import com.devflowhub.backend.security.TaskAccessService;
import com.devflowhub.backend.util.TextNormalizer;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

@Service
@Transactional(readOnly = true)
public class TaskService {

    private final TaskRepository taskRepository;
    private final ProjectRepository projectRepository;
    private final CollaboratorRepository collaboratorRepository;
    private final Clock clock;
    private final CurrentCollaboratorResolver
            currentCollaboratorResolver;
    private final TaskAccessService taskAccessService;

    public TaskService(
            TaskRepository taskRepository,
            ProjectRepository projectRepository,
            CollaboratorRepository collaboratorRepository,
            Clock clock,
            CurrentCollaboratorResolver
                    currentCollaboratorResolver,
            TaskAccessService taskAccessService
    ) {
        this.taskRepository = taskRepository;
        this.projectRepository = projectRepository;
        this.collaboratorRepository = collaboratorRepository;
        this.clock = clock;
        this.currentCollaboratorResolver =
                currentCollaboratorResolver;
        this.taskAccessService = taskAccessService;
    }

    public List<Task> findAll() {
        Long collaboratorId =
                currentCollaboratorResolver
                        .getRequiredId();

        return taskRepository
                .findAccessibleByCollaboratorIdAndStatus(
                        collaboratorId,
                        ProjectMembershipStatus.ACTIVE
                );
    }

    public Optional<Task> findById(Long id) {
        return Optional.of(
                taskAccessService
                        .getRequiredForView(id)
        );
    }

    public Task getRequired(Long id) {
        return taskAccessService
                .getRequiredForView(id);
    }

    public long count() {
        Long collaboratorId =
                currentCollaboratorResolver
                        .getRequiredId();

        return taskRepository
                .countAccessibleByCollaboratorIdAndStatus(
                        collaboratorId,
                        ProjectMembershipStatus.ACTIVE
                );
    }

    public long countByStatus(String status) {
        Long collaboratorId =
                currentCollaboratorResolver
                        .getRequiredId();

        return taskRepository
                .countAccessibleByCollaboratorIdAndStatusAndTaskStatus(
                        collaboratorId,
                        ProjectMembershipStatus.ACTIVE,
                        status
                );
    }

    public long getStoredTimeSeconds() {
        Long collaboratorId =
                currentCollaboratorResolver
                        .getRequiredId();

        Long total = taskRepository
                .sumAccessibleStoredTimeSecondsByCollaboratorIdAndStatus(
                        collaboratorId,
                        ProjectMembershipStatus.ACTIVE
                );

        return total == null ? 0L : total;
    }

    @Transactional
    public Task create(Task task) {
        task.setId(null);
        task.setTotalTimeSeconds(0L);
        task.setTimerActive(false);
        task.setTimerStartedAt(null);
        task.setCreatedAt(null);
        task.setUpdatedAt(null);

        taskAccessService.prepareForCreate(task);
        prepareAndValidate(task);

        return taskRepository.save(task);
    }

    @Transactional
    public Task update(Long id, Task updatedData) {
        Task existing = taskAccessService
                .getRequiredAndPrepareForUpdate(
                        id,
                        updatedData
                );

        prepareAndValidate(updatedData);

        existing.setTitle(updatedData.getTitle());
        existing.setDescription(updatedData.getDescription());
        existing.setPriority(updatedData.getPriority());
        existing.setProjectId(updatedData.getProjectId());
        existing.setAssigneeId(updatedData.getAssigneeId());
        existing.setPlannedStartDate(updatedData.getPlannedStartDate());
        existing.setDueDate(updatedData.getDueDate());

        // Timer state is changed only through the timer actions.
        if (!Boolean.TRUE.equals(existing.getTimerActive())) {
            existing.setStatus(updatedData.getStatus());
        }

        return taskRepository.save(existing);
    }

    @Transactional
    public Task changeStatus(Long id, String status) {
        Task task = taskAccessService.getRequiredForManagement(id);
        DomainValues.requireAllowed(status, DomainValues.TaskStatus.ALL, "Task status");
        if (Boolean.TRUE.equals(task.getTimerActive())) {
            throw new InvalidOperationException("Pause the active timer before changing task status.");
        }
        task.setStatus(status);
        return taskRepository.save(task);
    }

    @Transactional
    public void delete(Long id) {
        Task task = taskAccessService
                .getRequiredForManagement(id);

        taskRepository.delete(task);
    }

    @Transactional
    public Task complete(Long id) {
        Task task = taskAccessService
                .getRequiredForAssigneeAction(id);

        if (DomainValues.TaskStatus.COMPLETED.equals(task.getStatus())) {
            return task;
        }

        addCurrentSessionToTotal(task);
        task.setTimerActive(false);
        task.setTimerStartedAt(null);
        task.setStatus(DomainValues.TaskStatus.COMPLETED);

        return taskRepository.save(task);
    }

    @Transactional
    public Task startTimer(Long id) {
        Task task = taskAccessService
                .getRequiredForAssigneeAction(id);

        ensureTimerCanStart(task);

        if (!Boolean.TRUE.equals(task.getTimerActive())) {
            task.setTimerActive(true);
            task.setTimerStartedAt(now());
            task.setStatus(DomainValues.TaskStatus.IN_PROGRESS);
        }

        return taskRepository.save(task);
    }

    @Transactional
    public Task pauseTimer(Long id) {
        Task task = taskAccessService
                .getRequiredForAssigneeAction(id);

        if (!Boolean.TRUE.equals(task.getTimerActive()) || task.getTimerStartedAt() == null) {
            throw new InvalidOperationException("The timer is not active.");
        }

        addCurrentSessionToTotal(task);
        task.setTimerActive(false);
        task.setTimerStartedAt(null);

        return taskRepository.save(task);
    }

    @Transactional
    public Task resumeTimer(Long id) {
        return startTimer(id);
    }

    public Long getTotalTime(Long id) {
        Task task = taskAccessService
                .getRequiredForView(id);

        long totalTime = safeTotal(task);

        if (Boolean.TRUE.equals(task.getTimerActive()) && task.getTimerStartedAt() != null) {
            return totalTime + elapsedSeconds(task.getTimerStartedAt());
        }

        return totalTime;
    }

    public Task getTimer(Long id) {
        return taskAccessService
                .getRequiredForView(id);
    }

    private void prepareAndValidate(Task task) {
        if (task.getPlannedStartDate() != null && task.getDueDate() != null
                && task.getDueDate().isBefore(task.getPlannedStartDate())) {
            throw new InvalidOperationException("Task due date cannot be before its planned start date.");
        }
        task.setTitle(TextNormalizer.trim(task.getTitle()));
        task.setDescription(TextNormalizer.trimToNull(task.getDescription()));
        task.setStatus(TextNormalizer.upperOrDefault(
                task.getStatus(),
                DomainValues.TaskStatus.PENDING
        ));
        task.setPriority(TextNormalizer.upperOrDefault(
                task.getPriority(),
                DomainValues.TaskPriority.MEDIUM
        ));

        DomainValues.requireAllowed(
                task.getStatus(),
                DomainValues.TaskStatus.ALL,
                "Task status"
        );
        DomainValues.requireAllowed(
                task.getPriority(),
                DomainValues.TaskPriority.ALL,
                "Task priority"
        );

        if (task.getProjectId() != null && !projectRepository.existsById(task.getProjectId())) {
            throw new InvalidOperationException("The selected project does not exist.");
        }

        if (task.getAssigneeId() != null && !collaboratorRepository.existsById(task.getAssigneeId())) {
            throw new InvalidOperationException("The selected assignee does not exist.");
        }
    }

    private void ensureTimerCanStart(Task task) {
        if (DomainValues.TaskStatus.COMPLETED.equals(task.getStatus())) {
            throw new InvalidOperationException("A completed task cannot restart its timer.");
        }
    }

    private void addCurrentSessionToTotal(Task task) {
        if (Boolean.TRUE.equals(task.getTimerActive()) && task.getTimerStartedAt() != null) {
            task.setTotalTimeSeconds(safeTotal(task) + elapsedSeconds(task.getTimerStartedAt()));
        }
    }

    private long safeTotal(Task task) {
        return task.getTotalTimeSeconds() == null ? 0L : task.getTotalTimeSeconds();
    }

    private long elapsedSeconds(LocalDateTime start) {
        return Math.max(0L, Duration.between(start, now()).getSeconds());
    }

    private LocalDateTime now() {
        return LocalDateTime.now(clock);
    }

}
