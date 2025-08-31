exports.up = function(knex) {
  return knex.schema
    .createTable('exam_templates', (table) => {
      table.increments('id').primary();
      table.string('title').notNullable();
      table.string('subject').notNullable();
      table.text('description');
      table.string('form_id').unique().notNullable();
      table.integer('total_score').defaultTo(100);
      table.json('grading_rubric');
      table.boolean('is_active').defaultTo(true);
      table.timestamp('created_at').defaultTo(knex.fn.now());
      table.timestamp('updated_at').defaultTo(knex.fn.now());
      
      table.index(['form_id']);
      table.index(['is_active']);
    })
    
    .createTable('student_submissions', (table) => {
      table.increments('id').primary();
      table.string('form_id').notNullable();
      table.string('response_id').unique().notNullable();
      table.integer('exam_id').unsigned();
      table.string('student_email').notNullable();
      table.string('student_name').notNullable();
      table.json('answers').notNullable();
      table.timestamp('submitted_at').notNullable();
      table.timestamp('graded_at');
      table.enum('status', ['pending', 'processing', 'graded', 'failed']).defaultTo('pending');
      table.timestamp('created_at').defaultTo(knex.fn.now());
      
      table.foreign('exam_id').references('exam_templates.id').onDelete('CASCADE');
      table.index(['form_id']);
      table.index(['student_email']);
      table.index(['status']);
      table.index(['submitted_at']);
    })
    
    .createTable('grading_results', (table) => {
      table.increments('id').primary();
      table.integer('submission_id').unsigned().notNullable();
      table.integer('total_score').notNullable();
      table.integer('max_score').notNullable();
      table.string('grade', 5);
      table.json('detailed_feedback');
      table.text('overall_feedback');
      table.string('grading_version').defaultTo('1.0');
      table.timestamp('graded_at').defaultTo(knex.fn.now());
      table.timestamp('created_at').defaultTo(knex.fn.now());
      
      table.foreign('submission_id').references('student_submissions.id').onDelete('CASCADE');
      table.index(['submission_id']);
      table.index(['graded_at']);
    })
    
    .createTable('email_logs', (table) => {
      table.increments('id').primary();
      table.integer('submission_id').unsigned();
      table.string('recipient_email').notNullable();
      table.string('message_id');
      table.enum('status', ['sent', 'failed', 'bounced']).defaultTo('sent');
      table.text('error_message');
      table.timestamp('sent_at').defaultTo(knex.fn.now());
      
      table.foreign('submission_id').references('student_submissions.id').onDelete('CASCADE');
      table.index(['recipient_email']);
      table.index(['status']);
      table.index(['sent_at']);
    })
    
    .createTable('processing_queue', (table) => {
      table.increments('id').primary();
      table.integer('submission_id').unsigned().notNullable();
      table.enum('task_type', ['grade', 'email']).notNullable();
      table.enum('status', ['pending', 'processing', 'completed', 'failed']).defaultTo('pending');
      table.integer('retry_count').defaultTo(0);
      table.json('task_data');
      table.text('error_message');
      table.timestamp('created_at').defaultTo(knex.fn.now());
      table.timestamp('processed_at');
      
      table.foreign('submission_id').references('student_submissions.id').onDelete('CASCADE');
      table.index(['task_type', 'status']);
      table.index(['created_at']);
    })
    
    .createTable('system_logs', (table) => {
      table.increments('id').primary();
      table.enum('level', ['info', 'warn', 'error']).notNullable();
      table.string('service').notNullable();
      table.string('action').notNullable();
      table.json('metadata');
      table.text('message');
      table.timestamp('created_at').defaultTo(knex.fn.now());
      
      table.index(['level']);
      table.index(['service']);
      table.index(['created_at']);
    });
};

exports.down = function(knex) {
  return knex.schema
    .dropTableIfExists('system_logs')
    .dropTableIfExists('processing_queue')
    .dropTableIfExists('email_logs')
    .dropTableIfExists('grading_results')
    .dropTableIfExists('student_submissions')
    .dropTableIfExists('exam_templates');
};